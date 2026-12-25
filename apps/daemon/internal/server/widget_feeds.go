package server

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

// The host selects the directory and browser for the entire Widget execution.
// A script may supply only a Feed ID and parameters.
type widgetFeedsKey struct{}
type widgetFeeds struct {
	directory    string
	lease        *BrowserLease
	mu           sync.Mutex
	dependencies map[string]string
}

func recordWidgetDependencies(ctx context.Context, dependencies map[string]string) {
	if scope, ok := ctx.Value(widgetFeedsKey{}).(*widgetFeeds); ok {
		scope.mu.Lock()
		defer scope.mu.Unlock()
		mergeDependencies(scope.dependencies, dependencies)
	}
}

// Private Sources use the same compiler but never enter the public catalog.
// The dot in their internal ID cannot occur in a public Source directory ID.
func (i *widgets) privateSource(ctx context.Context, directory string) (*Source, error) {
	name := filepath.Base(directory)
	path := filepath.Join(directory, "source.json")
	if _, err := os.Lstat(path); errors.Is(err, os.ErrNotExist) {
		return nil, nil
	} else if err != nil {
		return nil, err
	}
	resolved, err := safeFile(directory, "source.json")
	if err != nil {
		return nil, err
	}
	i.mu.RLock()
	previous := i.sources[name]
	i.mu.RUnlock()
	if previous != nil && previous.Directory == directory && previous.manifestPath == resolved && previous.unchanged() {
		return previous, nil
	}
	definition, err := readBounded(resolved, 16<<20)
	if err != nil {
		return nil, err
	}
	source := &Source{ID: "widget." + name, Directory: directory, manifestPath: resolved, SecretID: "widget-source:" + name}
	if err := source.compileManifest(ctx, definition, true); err != nil {
		return nil, fmt.Errorf("source.json: %w", err)
	}
	source.recordManifestDependencies(definition)
	source.Revision = fingerprint("widget-source", source.Dependencies)
	i.mu.Lock()
	i.sources[name] = source
	i.mu.Unlock()
	return source, nil
}

func (s *Server) loadWidgetFeed(ctx context.Context, scope *widgetFeeds, id string, params Object) (Load, error) {
	var execution *feedExecution
	if strings.Contains(id, ":") {
		var err error
		execution, err = s.resolveLoadExecution(ctx, id, params)
		if err != nil {
			return Load{}, err
		}
	} else {
		source, err := s.widgets.privateSource(ctx, scope.directory)
		if err != nil {
			return Load{}, err
		}
		if source != nil {
			execution = source.execution(id)
			if execution != nil {
				execution.privateDependencies = maps.Clone(source.Dependencies)
			}
		}
	}
	if execution == nil {
		return Load{}, fail("FEED_NOT_FOUND", "Feed is unavailable")
	}
	// A nested call owns its usage flag, but cannot switch browser sessions.
	var lease *BrowserLease
	if parent := scope.lease; parent != nil && execution.mayUseBrowser() {
		lease = &BrowserLease{pinned: parent.pinned, ID: parent.ID, Revision: parent.Revision, client: parent.client, Context: parent.Context}
		defer func() {
			if lease.Used.Load() {
				parent.Used.Store(true)
			}
		}()
	}
	return s.loadResolvedFeed(ctx, execution, params, "", lease, feedCacheTTL)
}
