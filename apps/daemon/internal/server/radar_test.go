package server

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
	"newsnext/server/internal/script"
)

func TestRadarWithoutFeeds(t *testing.T) {
	// Nil engine and browser transport prove the empty path never enters either.
	app := &Server{catalog: &catalog{feeds: map[string]Object{}}}
	count, err := app.radarCount(Object{"url": "https://example.test/"})
	if err != nil || number(object(count)["count"]) != 0 {
		t.Fatalf("Empty badge: %v, %v", count, err)
	}
	suggestions, err := app.radar(context.Background(), Object{"url": "https://example.test/", "browserId": "unused"})
	if err != nil || len(array(suggestions)) != 0 {
		t.Fatalf("Empty discovery: %v, %v", suggestions, err)
	}
	suggestions, err = app.radar(context.Background(), Object{"subscription": Object{"feedUrl": "https://example.test/feed"}})
	if err != nil || len(array(suggestions)) != 1 {
		t.Fatalf("Built-in RSS subscription failed without Sources: %v", err)
	}
}

func TestRadarPlanInvalidation(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	config, err := ResolveConfig(Options{Root: t.TempDir(), Resources: resources, Create: true})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(config.Sources, 0700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(config.Sources, "example.json")
	write := func(radar string) {
		t.Helper()
		body := `{"title":"Example","color":"blue","feeds":[{"id":"feed","network":[],"metadata":{"url":"https://example.test/"},"loader":{"type":"rss","url":"https://example.test/feed"}` + radar + `}]}`
		if err := os.WriteFile(path, []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write("")
	engine := script.New(resources)
	defer engine.Close()
	logs, err := newLogger(config.Logs)
	if err != nil {
		t.Fatal(err)
	}
	defer logs.close()
	cat := &catalog{config: config, engine: engine, logs: logs, events: &eventBus{}}
	if err := cat.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	app := &Server{Config: config, ctx: context.Background(), catalog: cat, engine: engine}
	input := Object{"url": "https://example.test/", "title": "Example"}
	count, err := app.radarCount(input)
	if err != nil || number(object(count)["count"]) != 1 {
		t.Fatalf("Initial badge: %v, %v", count, err)
	}
	revision := cat.RadarRevision()
	if err := cat.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	if cat.RadarRevision() != revision {
		t.Fatal("Unchanged catalog invalidated Radar")
	}
	engine.Close()
	if _, err := app.radarCount(input); err != nil {
		t.Fatalf("Cached badge entered VM: %v", err)
	}
	for _, changed := range []Object{{"url": "https://example.test/other", "title": "Example"}, {"url": "https://example.test/", "title": "Changed"}} {
		if _, err := app.radarCount(changed); err == nil {
			t.Fatal("URL/title change reused stale plan")
		}
	}
	replacement := script.New(resources)
	defer replacement.Close()
	cat.engine = replacement
	write(`,"radar":[]`)
	if err := cat.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	if cat.RadarRevision() == revision {
		t.Fatal("Catalog revision did not change")
	}
	if _, err := app.radarCount(input); err == nil {
		t.Fatal("Catalog change reused stale plan")
	}
	app.engine = replacement
	count, err = app.radarCount(input)
	if err != nil || number(object(count)["count"]) != 0 {
		t.Fatalf("Changed badge: %v, %v", count, err)
	}
}

func TestRadarReadsFreshPage(t *testing.T) {
	if err := initializeContracts(); err != nil {
		t.Fatal(err)
	}
	resources, _ := filepath.Abs("../../dist")
	engine := script.New(resources)
	defer engine.Close()
	feed := Object{"id": "example:feed", "metadata": Object{"url": "https://example.test/"}, "radar": []any{Object{"id": "page", "match": Object{"hosts": []string{"example.test"}}, "patch": Object{"metadata": Object{"title": Object{"select": "h1"}}}}}}
	app := &Server{Config: Config{Options: Options{Root: t.TempDir()}}, ctx: context.Background(), engine: engine, catalog: &catalog{
		feeds:   map[string]Object{"example:feed": feed},
		sources: map[string]*Source{"example": {ID: "example", Feeds: map[string]Object{"example:feed": feed}}},
	}}
	workspace, err := openWorkspace(app.Config.Root, false, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { workspace.Close() })
	app.workspace = workspace
	app.browsers = newBrowsers(app.Config, &app.events, nil, newRequestQueue(context.Background(), defaultRequestPolicy), app.workspace)
	app.browsers.app = app
	app.web = newWebServer(app)
	if err := app.web.startBrowserHTTP(); err != nil {
		t.Fatal(err)
	}
	defer app.web.close(context.Background())
	var calls atomic.Int32
	connectTestBrowser(t, app, "test", func(_ context.Context, name string, input Object) (any, error) {
		if name != "browser.radar" || len(array(input["pageQueries"])) != 1 || input["count"] != nil {
			return nil, fmt.Errorf("Invalid browser inspection: %s", raw(input))
		}
		return Object{"pageSelections": Object{`["h1","","","","","",false,""]`: fmt.Sprintf("Page %d", calls.Add(1))}}, nil
	})
	input := Object{"url": "https://example.test/", "title": "Example", "tabId": 1, "browserId": "test"}
	if _, err := app.radarCount(input); err != nil {
		t.Fatal(err)
	}
	for index := 1; index <= 2; index++ {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		result, err := app.radar(ctx, input)
		cancel()
		if err != nil {
			t.Fatal(err)
		}
		suggestions := array(result)
		if len(suggestions) != 1 || feedText(object(object(object(suggestions[0])["patch"])["metadata"])["title"]) != fmt.Sprintf("Page %d", index) {
			t.Fatalf("Stale page data: %s", raw(result))
		}
	}
	if calls.Load() != 2 || len(app.radarPlans.entries) != 1 {
		t.Fatalf("Plan/page ownership: calls=%d, plans=%d", calls.Load(), len(app.radarPlans.entries))
	}
}

func TestRadarPlanCacheBounds(t *testing.T) {
	var cache radarPlanCache
	for index := range 129 {
		cache.put(radarPlanKey{1, fmt.Sprint(index), ""}, json.RawMessage(`{}`))
	}
	if len(cache.entries) != 128 || cache.get(radarPlanKey{1, "0", ""}) != nil {
		t.Fatal("Plan count is unbounded")
	}
	cache.put(radarPlanKey{2, "large", ""}, json.RawMessage(strings.Repeat("x", 5<<20)))
	cache.put(radarPlanKey{2, "next", ""}, json.RawMessage(strings.Repeat("x", 5<<20)))
	if cache.size > 8<<20 || len(cache.entries) != 1 {
		t.Fatal("Plan bytes are unbounded")
	}
	cache.put(radarPlanKey{1, "stale", ""}, json.RawMessage(`{}`))
	if cache.get(radarPlanKey{1, "stale", ""}) != nil {
		t.Fatal("Stale execution replaced new catalog plans")
	}
}
