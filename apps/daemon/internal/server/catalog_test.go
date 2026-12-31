package server

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"

	"newsnext/server/internal/script"
)

func testCatalog(t testing.TB) *catalog {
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

func TestSourceListReferencesOrderedFeedsAndGetKeepsDescriptorsPrivate(t *testing.T) {
	cat := testCatalog(t)
	ctx := t.Context()
	app := &Server{catalog: cat}
	const target = `{"title":"Target","color":"slate","feeds":[
		{"id":"z","network":[],"loader":{"type":"rss","url":"https://example.test/z"}},
		{"id":"a","network":[],"loader":{"type":"rss","url":"https://example.test/a"}}
	]}`
	for id, definition := range map[string]string{"example": target, "other": catalogDefinition} {
		if err := writePrivateBytes(filepath.Join(cat.config.Sources, id+".json"), []byte(definition)); err != nil {
			t.Fatal(err)
		}
	}
	if err := cat.Refresh(ctx); err != nil {
		t.Fatal(err)
	}
	get := func() Object {
		t.Helper()
		result, err := app.dispatch(ctx, "source.get", Object{"sourceId": "example"})
		if err != nil {
			t.Fatal(err)
		}
		return object(result)
	}
	source := get()
	feeds := array(source["feeds"])
	if cat.Source("other").Feeds != nil || len(feeds) != 2 || object(feeds[0])["id"] != "example:a" || object(feeds[1])["id"] != "example:z" {
		t.Fatalf("Unexpected resolution or ordering: %s", raw(source))
	}
	list, err := app.dispatch(ctx, "source.list", Object{})
	if err != nil || len(array(list)) != 2 {
		t.Fatalf("Unexpected list: %s, %v", raw(list), err)
	}
	summary := object(array(list)[0])
	if summary["id"] != "example" || summary["feeds"] != nil || !slices.Equal(stringArray(summary["feedIds"]), []string{"example:a", "example:z"}) {
		t.Fatal(summary)
	}
	before := canonical(source)
	object(object(feeds[0])["source"])["title"] = "Changed"
	if canonical(get()) != before {
		t.Fatal("Source query exposed the cached descriptor")
	}

}

func TestCatalogListContractsAndReload(t *testing.T) {
	ctx := t.Context()
	cat := testCatalog(t)
	app := &Server{catalog: cat}
	path := filepath.Join(cat.config.Sources, "example.json")
	read := func(name string) json.RawMessage {
		t.Helper()
		result, err := app.dispatch(ctx, name, Object{})
		if err != nil {
			t.Fatal(err)
		}
		if err := validateOutput(name, jsonValueForSchema(result)); err != nil {
			t.Fatal(err)
		}
		return result.(json.RawMessage)
	}
	for _, name := range []string{"feed.list", "source.list"} {
		if err := validateOutput(name, []any{42}); err == nil {
			t.Fatalf("%s accepted a scalar descriptor", name)
		}
	}
	for _, name := range []string{"feed.get", "source.get"} {
		if err := validateOutput(name, Object{}); err == nil {
			t.Fatalf("%s accepted an empty descriptor", name)
		}
	}
	if err := writePrivateBytes(path, []byte(catalogDefinition)); err != nil {
		t.Fatal(err)
	}
	if err := cat.Refresh(ctx); err != nil {
		t.Fatal(err)
	}
	for _, title := range []string{"Ready", "Edited"} {
		if title == "Edited" {
			if err := writePrivateBytes(path, []byte(strings.Replace(catalogDefinition, "Ready", title, 1))); err != nil {
				t.Fatal(err)
			}
		}
		feeds := read("feed.list")
		sources := read("source.list")
		feed := object(array(feeds)[0])
		source := object(array(sources)[0])
		for name, params := range map[string]Object{"source.get": {"sourceId": source["id"]}, "feed.get": {"feedId": feed["id"]}} {
			detail, err := app.dispatch(ctx, name, params)
			if err != nil {
				t.Fatal(err)
			}
			if err := validateOutput(name, detail); err != nil {
				t.Fatal(err)
			}
		}
		if source["title"] != title || object(feed["source"])["title"] != title || feed["network"] != nil || !slices.Equal(stringArray(source["feedIds"]), []string{text(feed["id"])}) {
			t.Fatalf("Mismatched catalog after %s: %s, %s", title, feeds, sources)
		}
		feeds[0], sources[0] = '!', '!'
		if !json.Valid(read("feed.list")) || !json.Valid(read("source.list")) {
			t.Fatal("A caller modified a shared catalog result")
		}
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := cat.Refresh(ctx); err != nil {
		t.Fatal(err)
	}
	if string(read("feed.list")) != "[]" || string(read("source.list")) != "[]" {
		t.Fatal("Removed Source remained in discovery")
	}
}

func TestCatalogDuplicateSourceDoesNotShadowOrRemoveHistory(t *testing.T) {
	cat := testCatalog(t)
	flat := filepath.Join(cat.config.Sources, "example.json")
	nested := filepath.Join(cat.config.Sources, "example", "source.json")
	refresh := func(available bool) {
		t.Helper()
		if err := cat.Refresh(t.Context()); err != nil {
			t.Fatal(err)
		}
		feed, err := cat.ResolveFeed(t.Context(), "example:feed")
		if err != nil || (feed != nil) != available || missingStorageSource(cat.Source("example")) {
			t.Fatalf("Expected available=%t and preserved history, got %v, %v", available, feed, err)
		}
	}
	if err := writePrivateBytes(flat, []byte(catalogDefinition)); err != nil {
		t.Fatal(err)
	}
	refresh(true)
	if err := writePrivateBytes(nested, []byte(catalogDefinition)); err != nil {
		t.Fatal(err)
	}
	refresh(false)
	if _, _, err := ValidateSources(t.Context(), cat.config.Sources); err == nil {
		t.Fatal("Validator accepted duplicate Source ID")
	}
	if err := os.Remove(flat); err != nil {
		t.Fatal(err)
	}
	refresh(true)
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
	for _, name := range []string{"old.js", "old.ts"} {
		if err := os.WriteFile(filepath.Join(cat.config.Sources, name), []byte(`throw Error("Script Sources are unsupported")`), 0600); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"index.js", "index.ts"} {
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
	if _, err := app.dispatch(t.Context(), "board.update", Object{"boardId": boardID, "name": "Renamed"}); err != nil {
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

func BenchmarkCatalogList(b *testing.B) {
	cat := testCatalog(b)
	for n := range 100 {
		path := filepath.Join(cat.config.Sources, fmt.Sprintf("sample-%d.json", n))
		if err := writePrivateBytes(path, []byte(catalogDefinition)); err != nil {
			b.Fatal(err)
		}
	}
	if err := cat.Refresh(b.Context()); err != nil {
		b.Fatal(err)
	}
	if _, err := cat.list(b.Context(), "feed.list"); err != nil {
		b.Fatal(err)
	}
	b.Run("100", func(b *testing.B) {
		for b.Loop() {
			if _, err := cat.list(b.Context(), "feed.list"); err != nil {
				b.Fatal(err)
			}
		}
	})
}
