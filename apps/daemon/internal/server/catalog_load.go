package server

import (
	"context"
	"fmt"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/MoeForge/moego/json"
	"newsnext/server/internal/script"
)

func (source *Source) setCatalogFeeds(feeds []Object) error {
	descriptors := make(map[string]Object, len(feeds))
	networks := make(map[string][]feedNetworkRule, len(feeds))
	imageProxy := make(map[string][]feedNetworkRule)
	for _, feed := range feeds {
		id := text(feed["id"])
		var rules []feedNetworkRule
		if err := json.Unmarshal(raw(feed["network"]), &rules); err != nil || rules == nil {
			return fmt.Errorf("Invalid network rules for Feed %q", id)
		}
		descriptors[id] = feed
		networks[id] = rules
		if value := feed["imageProxy"]; value != nil {
			var options []feedNetworkRule
			if err := json.Unmarshal(raw(value), &options); err != nil {
				return fmt.Errorf("Invalid image proxy options for Feed %q", id)
			}
			imageProxy[id] = options
		}
	}
	source.Feeds, source.requestNetworks, source.imageProxy = descriptors, networks, imageProxy
	return nil
}

// Resolve executes only the requested Source. Unrelated entries never hold its lock.
func (c *catalog) Resolve(ctx context.Context, id string) (*Source, error) {
	for {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		source := c.Source(id)
		if source == nil {
			return nil, nil
		}
		if source.Feeds != nil && dependenciesUnchanged(source.Dependencies) {
			if len(source.Feeds) == 0 {
				return nil, nil
			}
			return source, nil
		}
		resolved, err := c.resolve(ctx, source)
		if err != nil {
			return nil, err
		}
		if resolved == nil {
			continue // Discovery or another request replaced this entry.
		}
		if len(resolved.Feeds) == 0 {
			return nil, nil
		}
		return resolved, nil
	}
}

func (c *catalog) resolve(ctx context.Context, source *Source) (*Source, error) {
	select {
	case source.loading <- struct{}{}:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	defer func() { <-source.loading }()
	if c.Source(source.ID) != source {
		return nil, nil
	}
	next, err := c.loadSource(ctx, source)
	if err != nil {
		return nil, err
	}
	c.mu.Lock()
	if c.sources[source.ID] != source || ctx.Err() != nil {
		c.mu.Unlock()
		return nil, ctx.Err()
	}
	changed := map[string]bool{}
	for id := range source.Feeds {
		delete(c.feeds, id)
		changed[id] = true
	}
	for id, feed := range next.Feeds {
		c.feeds[id] = feed
		changed[id] = true
	}
	c.sources[source.ID] = next
	c.radarRevision++
	c.mu.Unlock()
	// First-use resolution is not a configuration change. Readers already receive
	// the resolved descriptors, and collection must not restart on every cache fill.
	if source.Feeds != nil {
		ids := []string{}
		for id := range changed {
			ids = append(ids, id)
		}
		sort.Strings(ids)
		c.events.publish(Event{Name: "source.catalogChanged", Payload: Object{"feedIds": ids}})
	}
	select {
	case c.dependenciesChanged <- struct{}{}:
	default:
	}
	return next, nil
}

func (c *catalog) ResolveFeed(ctx context.Context, id string) (Object, error) {
	sourceID, _, _ := strings.Cut(id, ":")
	source, err := c.Resolve(ctx, sourceID)
	if err != nil || source == nil {
		return nil, err
	}
	return clone(source.Feeds[id]), nil
}

func (c *catalog) ResolveAll(ctx context.Context) error {
	c.mu.RLock()
	ids := []string{}
	for id := range c.sources {
		ids = append(ids, id)
	}
	c.mu.RUnlock()
	sort.Strings(ids)
	for _, id := range ids {
		if _, err := c.Resolve(ctx, id); err != nil {
			return err
		}
	}
	return nil
}

func (c *catalog) loadSource(ctx context.Context, previous *Source) (*Source, error) {
	source := &Source{ID: previous.ID, Paths: previous.Paths, loading: previous.loading, Dependencies: map[string]string{}}
	for _, path := range source.Paths {
		source.Dependencies[path] = fileHash(path)
	}
	for _, path := range source.Paths {
		definition, err := readBounded(path, 16*1024*1024)
		input := Object{"sourceId": source.ID, "source": json.RawMessage(definition)}
		var modules map[string]string
		var output script.Result
		if err == nil {
			execution, cancel := context.WithTimeout(ctx, 15*time.Second)
			output, err = c.engine.Run(execution, "catalog", input, filepath.Dir(path), script.Host{}, nil)
			cancel()
		}
		if err == nil {
			modules, err = sourceModules(definition, filepath.Dir(path))
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		var feeds []Object
		if err == nil {
			err = json.Unmarshal(output.Value, &feeds)
		}
		if err == nil {
			err = source.setCatalogFeeds(feeds)
		}
		if err != nil {
			c.logs.write("warn", "newsnext::sources", fmt.Sprintf("Skipping Source %s (%s): %v", source.ID, path, err))
			continue
		}
		source.Definition = definition
		source.Directory, source.Modules = filepath.Dir(path), modules
		for _, module := range modules {
			source.Dependencies[module] = fileHash(module)
		}
		for path, hash := range output.Dependencies {
			source.Dependencies[path] = hash
		}
		break
	}
	if source.Feeds == nil {
		source.Feeds = map[string]Object{}
	}
	observed := map[string]string{}
	for path := range previous.Dependencies {
		observed[path] = fileHash(path)
	}
	if len(source.Feeds) == 0 {
		// Failed edits must keep their previous watch paths so restoring a
		// callback can recover without changing the manifest again.
		for path, hash := range observed {
			source.Dependencies[path] = hash
		}
	}
	source.baseDependencies = clone(source.Dependencies)
	source.feedDependencies = map[string]map[string]string{}
	source.Revision = fingerprint("source-module", []any{source.Dependencies, previous.Revision, observed})
	return source, nil
}
