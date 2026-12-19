package server

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"newsnext/server/internal/script"
)

func testCatalog(t *testing.T) *catalog {
	t.Helper()
	if err := initializeContracts(); err != nil {
		t.Fatal(err)
	}
	resources, err := filepath.Abs("../../dist")
	if err != nil {
		t.Fatal(err)
	}
	config, err := ResolveConfig(Options{Root: t.TempDir(), Resources: resources, Create: true})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(config.Sources, 0700); err != nil {
		t.Fatal(err)
	}
	logs, err := newLogger(config.Logs)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(logs.close)
	return &catalog{config: config, logs: logs, events: &eventBus{}}
}

func catalogRadarRevision(c *catalog) uint64 {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.radarRevision
}

func testSourceEngine(t *testing.T, cat *catalog) *script.Engine {
	t.Helper()
	engine := script.New(cat.config.Resources)
	t.Cleanup(engine.Close)
	return engine
}

const catalogDefinition = `{"title":"Ready","color":"slate","feeds":[{"id":"feed","network":[],"loader":{"type":"rss","url":"https://example.test/feed"}}]}`

func TestCatalogPreservesSourcePrecedenceAndInvalidatesLazyDefinitions(t *testing.T) {
	cat := testCatalog(t)
	plugin := filepath.Join(cat.config.Plugins, "example")
	if err := os.MkdirAll(filepath.Join(plugin, "sources"), 0700); err != nil {
		t.Fatal(err)
	}
	pluginSource := filepath.Join(plugin, "sources/shared.json")
	standalone := filepath.Join(cat.config.Sources, "shared.json")
	for path, body := range map[string]string{filepath.Join(plugin, "plugin.json"): `{"name":"Example"}`, pluginSource: catalogDefinition, standalone: `{}`} {
		if err := os.WriteFile(path, []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := cat.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	source, err := cat.Resolve(context.Background(), "shared")
	if err != nil || source == nil || source.Directory != filepath.Dir(pluginSource) {
		t.Fatal("invalid standalone Source did not fall back to the plugin", err)
	}
	if err := os.WriteFile(standalone, []byte(`{"title":"Standalone","color":"blue","feeds":[{"id":"other","network":[],"loader":{"type":"rss","url":"https://example.test/other"}}]}`), 0600); err != nil {
		t.Fatal(err)
	}
	source, err = cat.Resolve(context.Background(), "shared")
	if err != nil || source == nil || source.Directory != cat.config.Sources || cat.Feeds()["shared:other"] == nil || cat.Feeds()["shared:feed"] != nil {
		t.Fatal("standalone Source did not replace the plugin as a whole", err)
	}
	if err := os.Remove(standalone); err != nil {
		t.Fatal(err)
	}
	if err := cat.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	if feed, err := cat.ResolveFeed(context.Background(), "shared:feed"); err != nil || feed == nil || cat.Feeds()["shared:other"] != nil {
		t.Fatal("removing override did not restore plugin", err)
	}
}

func TestCatalogCanceledRefreshKeepsPublishedSources(t *testing.T) {
	cat := testCatalog(t)
	path := filepath.Join(cat.config.Sources, "stable.json")
	if err := os.WriteFile(path, []byte(catalogDefinition), 0600); err != nil {
		t.Fatal(err)
	}
	if err := cat.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	previous, err := cat.Resolve(context.Background(), "stable")
	if err != nil || previous == nil {
		t.Fatal("Source did not load", err)
	}
	revision := catalogRadarRevision(cat)
	if err := os.WriteFile(path, []byte(`{}`), 0600); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := cat.Refresh(ctx); !errors.Is(err, context.Canceled) {
		t.Fatal("refresh ignored cancellation", err)
	}
	if cat.Source("stable") != previous || catalogRadarRevision(cat) != revision {
		t.Fatal("canceled refresh replaced published catalog")
	}
}

func TestCatalogDiscoversManifestsWithoutExecutingScripts(t *testing.T) {
	cat := testCatalog(t)
	for index := range 300 {
		if err := os.WriteFile(filepath.Join(cat.config.Sources, fmt.Sprintf("unused-%d.json", index)), []byte(catalogDefinition), 0600); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"old.js", "old.mjs", "old.ts"} {
		if err := os.WriteFile(filepath.Join(cat.config.Sources, name), []byte(`throw Error("Script Sources are unsupported")`), 0600); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"index.js", "index.mjs", "index.ts"} {
		directory := filepath.Join(cat.config.Sources, "old-"+filepath.Ext(name)[1:])
		if err := os.MkdirAll(directory, 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(directory, name), []byte(`throw Error("Script Sources are unsupported")`), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := cat.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	if cat.SourceCount() != 300 || len(cat.Feeds()) != 0 {
		t.Fatal("discovery must index only manifests without resolving them")
	}
}

func TestCatalogUnchangedSavePreservesResolutionAndEvents(t *testing.T) {
	cat := testCatalog(t)
	path := filepath.Join(cat.config.Sources, "stable.json")
	if err := os.WriteFile(path, []byte(catalogDefinition), 0600); err != nil {
		t.Fatal(err)
	}
	if err := cat.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	previous, err := cat.Resolve(context.Background(), "stable")
	if err != nil {
		t.Fatal(err)
	}
	revision := catalogRadarRevision(cat)
	events, unsubscribe := cat.events.subscribe()
	defer unsubscribe()
	if err := os.WriteFile(path, []byte(catalogDefinition), 0600); err != nil {
		t.Fatal(err)
	}
	if err := cat.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	if cat.Source("stable") != previous || catalogRadarRevision(cat) != revision {
		t.Fatal("unchanged save replaced Source or revision")
	}
	select {
	case event := <-events:
		t.Fatalf("unchanged save published event: %#v", event)
	default:
	}
}

func TestCatalogResolvesSourcesIndependentlyAndSharesConcurrentRequests(t *testing.T) {
	cat := testCatalog(t)
	for _, name := range []string{"blocked", "ready"} {
		if err := os.WriteFile(filepath.Join(cat.config.Sources, name+".json"), []byte(catalogDefinition), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := cat.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	blocked := cat.Source("blocked")
	blocked.loading <- struct{}{}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	canceled, stop := context.WithTimeout(ctx, 20*time.Millisecond)
	if _, err := cat.Resolve(canceled, "blocked"); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal("waiting for Source ignored cancellation", err)
	}
	stop()
	var callers sync.WaitGroup
	results := make(chan *Source, 8)
	failures := make(chan error, 8)
	for range 8 {
		callers.Go(func() { source, err := cat.Resolve(ctx, "blocked"); results <- source; failures <- err })
	}
	if ready, err := cat.Resolve(ctx, "ready"); err != nil || ready == nil || ready.Feeds["ready:feed"] == nil {
		t.Fatal("unrelated Source was blocked", err)
	}
	<-blocked.loading
	callers.Wait()
	close(results)
	close(failures)
	for err := range failures {
		if err != nil {
			t.Fatal(err)
		}
	}
	resolved := cat.Source("blocked")
	for source := range results {
		if source != resolved || source.Feeds["blocked:feed"] == nil {
			t.Fatal("concurrent callers did not share the resolved Source")
		}
	}
}

func TestCatalogRefreshRetainsConcurrentResolutions(t *testing.T) {
	cat := testCatalog(t)
	for _, name := range []string{"stable", "ready"} {
		if err := os.WriteFile(filepath.Join(cat.config.Sources, name+".json"), []byte(catalogDefinition), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := cat.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	var workers sync.WaitGroup
	workers.Go(func() {
		for range 20 {
			if err := cat.Refresh(context.Background()); err != nil {
				t.Error(err)
			}
		}
	})
	workers.Go(func() {
		for range 20 {
			if source, err := cat.Resolve(context.Background(), "ready"); err != nil || source == nil {
				t.Error("Source resolution failed", err)
			}
		}
	})
	workers.Wait()
	if cat.Source("ready").Feeds["ready:feed"] == nil || cat.Feeds()["ready:feed"] == nil {
		t.Fatal("refresh discarded concurrent first-use resolution")
	}
}

func TestWorkspaceMutationsOnlyReadReferencedFeedDefinitions(t *testing.T) {
	// Changing an existing Board must work independently of catalog discovery.
	app := workspaceTestServer(t)
	boardID := app.workspace.Read().Data.BoardOrder[0]
	if _, err := app.action(t.Context(), ActionDescriptor{Name: "board.update", Kind: "mutation"}, Object{"boardId": boardID, "name": "Renamed"}); err != nil {
		t.Fatal(err)
	}
	app.catalog = &catalog{feeds: map[string]Object{
		"example:first": {"source": Object{"title": "First"}},
		"example:other": {"source": Object{"title": "Other"}},
	}}
	feeds := app.feedDefinitions([]string{"example:first", rssFeedID, "example:first", "missing"})
	if len(feeds) != 2 || feeds[rssFeedID] == nil || feeds["example:first"] == nil {
		t.Fatalf("Unexpected Feed definitions: %v", feeds)
	}
	object(feeds["example:first"]["source"])["title"] = "Changed"
	if object(app.catalog.feeds["example:first"]["source"])["title"] != "First" {
		t.Fatal("Workspace Feed definitions alias the live catalog")
	}
}
