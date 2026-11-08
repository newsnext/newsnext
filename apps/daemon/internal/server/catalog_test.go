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
	engine := script.New(resources)
	t.Cleanup(engine.Close)
	return &catalog{config: config, engine: engine, logs: logs, events: &eventBus{}}
}

func TestCatalogPreservesSourcePrecedenceAndInvalidatesLazyDefinitions(t *testing.T) {
	cat := testCatalog(t)
	plugin := filepath.Join(cat.config.Plugins, "example")
	if err := os.MkdirAll(filepath.Join(plugin, "sources"), 0700); err != nil {
		t.Fatal(err)
	}
	files := map[string]string{
		filepath.Join(plugin, "plugin.json"):            `{"name":"Example"}`,
		filepath.Join(plugin, "sources/shared.mjs"):     `export default {title:"Plugin",color:"slate",feeds:{feed:{loader:{type:"rss",url:"https://example.test/feed"}}}};`,
		filepath.Join(cat.config.Sources, "shared.mjs"): `export default {};`,
	}
	for path, body := range files {
		if err := os.WriteFile(path, []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := cat.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	source, err := cat.Resolve(context.Background(), "shared")
	if err != nil || source == nil || source.Entry != filepath.Join(plugin, "sources/shared.mjs") {
		t.Fatalf("invalid standalone Source did not fall back to the plugin: %v", err)
	}
	standalone := filepath.Join(cat.config.Sources, "shared.mjs")
	if err := os.WriteFile(standalone, []byte(`export default {title:"Standalone",color:"blue",feeds:{other:{loader:{type:"rss",url:"https://example.test/other"}}}};`), 0600); err != nil {
		t.Fatal(err)
	}
	source, err = cat.Resolve(context.Background(), "shared")
	if err != nil || source == nil || source.Entry != standalone || cat.Feeds()["shared:other"] == nil || cat.Feeds()["shared:feed"] != nil {
		t.Fatalf("changed standalone Source did not replace the plugin as a whole: %v", err)
	}
	if err := os.Remove(standalone); err != nil {
		t.Fatal(err)
	}
	if err := cat.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	if feed, err := cat.ResolveFeed(context.Background(), "shared:feed"); err != nil || feed == nil || cat.Feeds()["shared:other"] != nil {
		t.Fatalf("removing the override did not restore the plugin: %v", err)
	}
}

func TestCatalogRefreshKeepsAnEntryResolvedDuringDiscovery(t *testing.T) {
	cat := testCatalog(t)
	definition := `export default {title:"Ready",color:"slate",feeds:{feed:{loader:{type:"rss",url:"https://example.test/feed"}}}};`
	for _, name := range []string{"stable", "ready"} {
		if err := os.WriteFile(filepath.Join(cat.config.Sources, name+".mjs"), []byte(definition), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := cat.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	if _, err := cat.Resolve(context.Background(), "stable"); err != nil {
		t.Fatal(err)
	}
	started, release := filepath.Join(cat.config.Root, "started"), filepath.Join(cat.config.Root, "release")
	body := fmt.Sprintf(`import {access,writeFile} from "node:fs/promises"; await writeFile(%q,"started"); while (!await access(%q).then(()=>true,()=>false)) await new Promise(resolve=>setTimeout(resolve,10)); %s`, started, release, definition)
	if err := os.WriteFile(filepath.Join(cat.config.Sources, "stable.mjs"), []byte(body), 0600); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	done := make(chan error, 1)
	finished := make(chan struct{})
	go func() { defer close(finished); done <- cat.Refresh(ctx) }()
	t.Cleanup(func() { cancel(); <-finished })
	deadline := time.Now().Add(2 * time.Second)
	for {
		if _, err := os.Stat(started); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("refresh did not begin resolving the changed Source")
		}
		time.Sleep(5 * time.Millisecond)
	}
	ready, err := cat.Resolve(ctx, "ready")
	if err != nil || ready == nil {
		t.Fatal("discovery blocked an independent Source", err)
	}
	if err := os.WriteFile(release, nil, 0600); err != nil {
		t.Fatal(err)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if cat.Source("ready") != ready || cat.Feeds()["ready:feed"] == nil {
		t.Fatal("refresh discarded a concurrent first-use resolution")
	}
}

func TestCatalogCanceledRefreshKeepsPublishedSources(t *testing.T) {
	cat := testCatalog(t)
	body := `export default {title:"Stable",color:"slate",feeds:{feed:{loader:{type:"rss",url:"https://example.test/feed"}}}};`
	path := filepath.Join(cat.config.Sources, "stable.mjs")
	if err := os.WriteFile(path, []byte(body), 0600); err != nil {
		t.Fatal(err)
	}
	if err := cat.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	previous, err := cat.Resolve(context.Background(), "stable")
	if err != nil || previous == nil {
		t.Fatalf("Source did not load: %v", err)
	}
	revision := cat.RadarRevision()
	started := filepath.Join(cat.config.Root, "pending.started")
	pending := fmt.Sprintf(`import {writeFile} from "node:fs/promises"; await writeFile(%q, "started"); await new Promise(resolve => setTimeout(resolve, 60000)); export default {};`, started)
	if err := os.WriteFile(path, []byte(pending), 0600); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() { done <- cat.Refresh(ctx) }()
	deadline := time.Now().Add(2 * time.Second)
	for {
		if _, err := os.Stat(started); err == nil {
			break
		}
		if time.Now().After(deadline) {
			cancel()
			<-done
			t.Fatal("Source initialization did not begin")
		}
		time.Sleep(10 * time.Millisecond)
	}
	cancel()
	if err := <-done; !errors.Is(err, context.Canceled) {
		t.Fatalf("refresh did not report cancellation: %v", err)
	}
	if cat.Source("stable") != previous || cat.RadarRevision() != revision {
		t.Fatal("canceled refresh replaced the published catalog")
	}
}

func TestCatalogDiscoversManySourcesWithoutExecutingThem(t *testing.T) {
	cat := testCatalog(t)
	marker := filepath.Join(cat.config.Root, "unexpected-execution")
	body := fmt.Sprintf(`import {writeFile} from "node:fs/promises"; await writeFile(%q, "executed"); export default {};`, marker)
	for index := range 300 {
		if err := os.WriteFile(filepath.Join(cat.config.Sources, fmt.Sprintf("unused-%d.mjs", index)), []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := cat.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	if cat.SourceCount() != 300 || len(cat.Feeds()) != 0 {
		t.Fatal("discovery must index Sources without resolving descriptors")
	}
	if _, err := os.Stat(marker); !os.IsNotExist(err) {
		t.Fatal("discovery executed an unused Source", err)
	}
}

func TestCatalogUnchangedSavePreservesResolutionAndEvents(t *testing.T) {
	cat := testCatalog(t)
	count := filepath.Join(cat.config.Root, "executions")
	body := fmt.Sprintf(`import {appendFile} from "node:fs/promises"; await appendFile(%q,"execution\n"); export default {title:"Stable",color:"slate",feeds:{feed:{loader:{type:"rss",url:"https://example.test/feed"}}}};`, count)
	path := filepath.Join(cat.config.Sources, "stable.mjs")
	if err := os.WriteFile(path, []byte(body), 0600); err != nil {
		t.Fatal(err)
	}
	if err := cat.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	previous, err := cat.Resolve(context.Background(), "stable")
	if err != nil {
		t.Fatal(err)
	}
	revision := cat.RadarRevision()
	events, unsubscribe := cat.events.subscribe()
	defer unsubscribe()
	if err := os.WriteFile(path, []byte(body), 0600); err != nil {
		t.Fatal(err)
	}
	if err := cat.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	if cat.Source("stable") != previous || cat.RadarRevision() != revision {
		t.Fatal("unchanged save replaced the resolved Source or changed its revision")
	}
	if body, err := os.ReadFile(count); err != nil || string(body) != "execution\n" {
		t.Fatalf("unchanged save executed the Source again: %q, %v", body, err)
	}
	select {
	case event := <-events:
		t.Fatalf("unchanged save published an event: %#v", event)
	default:
	}
}

func TestCatalogResolvesSourcesIndependentlyAndSharesConcurrentRequests(t *testing.T) {
	cat := testCatalog(t)
	started := filepath.Join(cat.config.Root, "started")
	release := filepath.Join(cat.config.Root, "release")
	count := filepath.Join(cat.config.Root, "executions")
	definition := `export default {title:"Ready",color:"slate",feeds:{feed:{loader:{type:"rss",url:"https://example.test/feed"}}}};`
	body := fmt.Sprintf(`import {access,appendFile,writeFile} from "node:fs/promises"; await appendFile(%q,"execution\n"); await writeFile(%q,"started"); while (!await access(%q).then(()=>true,()=>false)) await new Promise(resolve=>setTimeout(resolve,10)); %s`, count, started, release, definition)
	for name, body := range map[string]string{"blocked.mjs": body, "ready.mjs": definition} {
		if err := os.WriteFile(filepath.Join(cat.config.Sources, name), []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := cat.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	var callers sync.WaitGroup
	results := make(chan *Source, 8)
	failures := make(chan error, 8)
	for range 8 {
		callers.Go(func() {
			source, err := cat.Resolve(ctx, "blocked")
			results <- source
			failures <- err
		})
	}
	t.Cleanup(func() { cancel(); callers.Wait() })
	deadline := time.Now().Add(2 * time.Second)
	for {
		if _, err := os.Stat(started); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("requested Source did not begin loading")
		}
		time.Sleep(5 * time.Millisecond)
	}
	canceled, stop := context.WithTimeout(ctx, 30*time.Millisecond)
	defer stop()
	if _, err := cat.Resolve(canceled, "blocked"); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("waiting for a Source ignored cancellation: %v", err)
	}
	if ready, err := cat.Resolve(ctx, "ready"); err != nil || ready == nil || ready.Feeds["ready:feed"] == nil {
		t.Fatalf("an unrelated Source blocked the requested one: %v", err)
	}
	if err := os.WriteFile(release, nil, 0600); err != nil {
		t.Fatal(err)
	}
	callers.Wait()
	close(results)
	close(failures)
	for err := range failures {
		if err != nil {
			t.Fatal(err)
		}
	}
	for source := range results {
		if source == nil || source.Feeds["blocked:feed"] == nil {
			t.Fatal("concurrent request did not receive the Source")
		}
	}
	if body, err := os.ReadFile(count); err != nil || string(body) != "execution\n" {
		t.Fatalf("concurrent requests evaluated the same Source more than once: %q, %v", body, err)
	}
}
