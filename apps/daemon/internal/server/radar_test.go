package server

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
)

func TestRadarWithoutFeeds(t *testing.T) {
	// Nil engine and browser transport prove the empty path never enters either.
	app := &Server{catalog: &catalog{feeds: map[string]Object{}}}
	count, err := app.radarCount(t.Context(), Object{"url": "https://example.test/"})
	if err != nil || number(object(count)["count"]) != 0 {
		t.Fatalf("Empty badge: %v, %v", count, err)
	}
	suggestions, err := app.radar(context.Background(), Object{"url": "https://example.test/"}, nil)
	if err != nil || len(array(suggestions)) != 0 {
		t.Fatalf("Empty discovery: %v, %v", suggestions, err)
	}
}

func TestRadarHashQueryWithEmptyPathSegment(t *testing.T) {
	feed := Object{
		"id":     "example:search",
		"params": Object{"q": Object{"type": "text", "default": ""}},
		"radar": []any{
			Object{
				"id": "query", "match": Object{"hosts": []string{"example.test"}, "location": "hash", "query": []string{"q"}},
				"patch": Object{"params": Object{"q": "{{ radar.query.q }}"}},
			},
			Object{
				"id": "path", "match": Object{"hosts": []string{"example.test"}, "location": "hash", "paths": []string{"/", "/search/n"}},
			},
		},
	}
	rules, err := compileRadarRules(t.Context(), feed)
	if err != nil {
		t.Fatal(err)
	}
	matcher := radarMatcher{}
	matcher.add(rules)
	input := Object{"url": "https://example.test/?q=outer#/search//n?q=a+b"}
	plan, err := matcher.plan(t.Context(), input)
	if err != nil || plan["count"] != 1 {
		t.Fatalf("Unexpected hash query count: %v, %v", plan, err)
	}
	got, err := matcher.suggestions(t.Context(), input)
	if err != nil || len(got) != 1 || object(got[0])["ruleId"] != "query" {
		t.Fatalf("Expected only the hash query rule, got %s, %v", raw(got), err)
	}
	if params := object(object(got[0])["patch"])["params"]; object(params)["q"] != "a b" {
		t.Fatalf("Unexpected hash query parameters: %v", params)
	}
}

func TestRadarIndexesRuleOncePerNormalizedHost(t *testing.T) {
	rules, err := compileRadarRules(t.Context(), Object{
		"id": "example:news",
		"radar": []any{Object{
			"id":    "news",
			"match": Object{"hosts": []string{"www.example.test", "other.test", "EXAMPLE.TEST"}},
		}},
	})
	if err != nil {
		t.Fatal(err)
	}
	matcher := radarMatcher{}
	matcher.add(rules)
	if len(matcher) != 2 || len(matcher["example.test"]) != 1 || len(matcher["other.test"]) != 1 {
		t.Fatalf("Unexpected host index: %v", matcher)
	}
}

func TestRadarSuggestionIdentityPreservesPatchStructure(t *testing.T) {
	rule := func(params Object) Object {
		return Object{
			"id": "search", "match": Object{"hosts": []string{"example.test"}},
			"patch": Object{"params": params},
		}
	}
	feed := Object{
		"id": "example:search",
		"params": Object{
			"a": Object{"type": "text", "default": ""},
			"b": Object{"type": "text", "default": ""},
		},
		"radar": []any{
			rule(Object{"a": "one,b:two"}),
			rule(Object{"a": "one", "b": "two"}),
			rule(Object{"b": "two", "a": "one"}),
		},
	}
	rules, err := compileRadarRules(t.Context(), feed)
	if err != nil {
		t.Fatal(err)
	}
	matcher := radarMatcher{}
	matcher.add(rules)
	got, err := matcher.suggestions(t.Context(), Object{"url": "https://example.test/"})
	if err != nil || len(got) != 2 || object(got[0])["id"] == object(got[1])["id"] {
		t.Fatalf("Expected two distinct suggestions and one duplicate, got %s, %v", raw(got), err)
	}
}

func TestRadarPlanInvalidation(t *testing.T) {
	config, err := ResolveConfig(Options{Root: t.TempDir(), Create: true})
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
	logs, err := newLogger(config.Logs)
	if err != nil {
		t.Fatal(err)
	}
	defer logs.close()
	cat := &catalog{config: config, logs: logs, events: &eventBus{}}
	if err := cat.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	app := &Server{Config: config, ctx: context.Background(), catalog: cat}
	input := Object{"url": "https://example.test/", "title": "Example"}
	count, err := app.radarCount(t.Context(), input)
	if err != nil || number(object(count)["count"]) != 1 {
		t.Fatalf("Initial badge: %v, %v", count, err)
	}
	// A URL-only match must not require a connected browser or capture page metadata.
	result, err := app.radar(t.Context(), input, nil)
	if err != nil || len(array(result)) != 1 || object(object(array(result)[0])["patch"])["metadata"] != nil {
		t.Fatalf("URL-only Radar: %v, %v", result, err)
	}
	revision := catalogRadarRevision(cat)
	if err := cat.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	if catalogRadarRevision(cat) != revision {
		t.Fatal("Unchanged catalog invalidated Radar")
	}
	if _, err := app.radarCount(t.Context(), input); err != nil {
		t.Fatalf("Cached badge entered VM: %v", err)
	}
	input["title"] = "Changed"
	if _, err := app.radarCount(t.Context(), input); err != nil {
		t.Fatal("Page title changes must not invalidate a URL match")
	}
	if _, err := app.radarCount(t.Context(), Object{"url": "https://example.test/other"}); err != nil || len(app.radarPlans.entries) != 2 {
		t.Fatal("A new URL must create a distinct plan", err)
	}
	write(`,"radar":[]`)
	if err := cat.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	if catalogRadarRevision(cat) == revision {
		t.Fatal("Catalog revision did not change")
	}
	count, err = app.radarCount(t.Context(), input)
	if err != nil || number(object(count)["count"]) != 0 {
		t.Fatalf("Changed badge: %v, %v", count, err)
	}
}

func TestRadarReadsFreshPage(t *testing.T) {
	if err := initializeContracts(); err != nil {
		t.Fatal(err)
	}
	feed := Object{"id": "example:feed", "params": Object{"scope": Object{"type": "text", "default": "all"}}, "radar": []any{Object{"id": "page", "match": Object{"hosts": []string{"example.test"}}, "patch": Object{"params": Object{"scope": Object{"type": "selected", "select": "button", "active": ".active", "values": []string{"one", "two"}}}}}}}
	app := &Server{Config: Config{Options: Options{Root: t.TempDir()}}, ctx: context.Background(), catalog: &catalog{
		feeds:   map[string]Object{"example:feed": feed},
		sources: map[string]*Source{"example": {ID: "example", Feeds: map[string]*sourceLoader{"example:feed": {descriptor: feed}}}},
	}}
	workspace, err := openWorkspace(app.Config.Root, false, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { workspace.Close() })
	app.workspace = workspace
	app.browsers = newBrowsers(app.Config, &app.events, app.workspace)
	app.browsers.app = app
	app.web = newWebServer(app)
	t.Setenv("NEWSNEXT_WEB_PORT", "0")
	t.Setenv("NEWSNEXT_WEB_HOST", "127.0.0.1")
	if err := app.web.start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { app.web.close(context.Background()) })
	var calls atomic.Int32
	connectTestBrowser(t, app, "test", func(_ context.Context, name string, input Object) (any, error) {
		if name != "browser.radar" || len(array(input["pageParams"])) != 1 || input["count"] != nil {
			return nil, fmt.Errorf("Invalid browser inspection: %s", raw(input))
		}
		return Object{"pageParamValues": Object{"example:feed:page:scope": fmt.Sprintf("Page %d", calls.Add(1))}}, nil
	})
	if _, err := app.radar(t.Context(), Object{"url": "https://example.test/", "tabId": 1}, nil); err == nil || calls.Load() != 0 {
		t.Fatalf("page inspection without an origin used the default browser: %v", err)
	}
	input := Object{"url": "https://example.test/", "title": "Example", "tabId": 1}
	if _, err := app.radarCount(t.Context(), input); err != nil {
		t.Fatal(err)
	}
	for index := 1; index <= 2; index++ {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		result, err := app.radar(ctx, input, app.browsers.Capture("test"))
		cancel()
		if err != nil {
			t.Fatal(err)
		}
		suggestions := array(result)
		if len(suggestions) != 1 || text(object(object(object(suggestions[0])["patch"])["params"])["scope"]) != fmt.Sprintf("Page %d", index) {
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
		cache.put(radarPlanKey{1, fmt.Sprint(index)}, json.RawMessage(`{}`))
	}
	if len(cache.entries) != 128 || cache.get(radarPlanKey{1, "0"}) != nil {
		t.Fatal("Plan count is unbounded")
	}
	cache.put(radarPlanKey{2, "large"}, json.RawMessage(strings.Repeat("x", 5<<20)))
	cache.put(radarPlanKey{2, "next"}, json.RawMessage(strings.Repeat("x", 5<<20)))
	if cache.size > 8<<20 || len(cache.entries) != 1 {
		t.Fatal("Plan bytes are unbounded")
	}
	cache.put(radarPlanKey{1, "stale"}, json.RawMessage(`{}`))
	if cache.get(radarPlanKey{1, "stale"}) != nil {
		t.Fatal("Stale execution replaced new catalog plans")
	}
}

func TestRadarUsesOnlyAuthenticatedDesktopStream(t *testing.T) {
	t.Setenv("NEWSNEXT_WEB_HOST", "127.0.0.1")
	s := browserTestApp(t)
	issuer := connectAccount(t, s, "origin", "work")
	authorizeTestDesktop(s, "native")
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	headers := http.Header{"Authorization": {"Bearer native"}}
	web, _ := openApplicationStream(t, ctx, s, nil)
	if result, err := s.openRadar(issuer, Object{"tabId": 1}); err == nil || result != nil || errorValue(err).Code != "RPC_DISCONNECTED" {
		t.Fatal("Radar requires a connected desktop", result, err)
	}
	s.web.mu.RLock()
	pending := len(s.web.radar)
	s.web.mu.RUnlock()
	if pending != 0 {
		t.Fatal("undelivered Radar ticket retained")
	}
	previous, _ := openApplicationStream(t, ctx, s, headers)
	desktop, _ := openApplicationStream(t, ctx, s, headers)
	for _, tab := range []int{2, 3} {
		result, err := s.openRadar(issuer, Object{"tabId": tab})
		if err != nil || len(result) != 0 {
			t.Fatal("expected desktop delivery without ticket in response", err)
		}
		launch := object(desktop("radar.open").Payload)
		ticket := text(launch["ticket"])
		s.web.mu.RLock()
		session := s.web.radar[ticket]
		s.web.mu.RUnlock()
		if launch["origin"] != s.URL() || session.input["tabId"] != tab || session.lease != issuer {
			t.Fatal("wrong Radar session")
		}
	}
	s.events.publish(Event{Name: "browser.changed"})
	for _, read := range []func(...string) Event{previous, web} {
		if read("browser.changed", "radar.open").Name != "browser.changed" {
			t.Fatal("ticket leaked to another stream")
		}
	}
}

func TestRadarConcurrentDiscoveryUsesOneIndexAndFreshTitles(t *testing.T) {
	feed := Object{"id": "example:profile", "radar": []any{Object{
		"id": "profile", "match": Object{"hosts": []string{"example.test"}, "paths": []string{"/:user"}},
		"patch": Object{"metadata": Object{"description": "{{ radar.page.title }} {{ radar.path.user }}"}},
	}}}
	app := &Server{catalog: &catalog{feeds: map[string]Object{"example:profile": feed}}}
	const readers = 16
	rules := make(chan *radarRule, readers)
	for i := range readers {
		go func() {
			var rule *radarRule
			defer func() { rules <- rule }()
			url := "https://example.test/alice"
			matcher, plan, err := app.radarPlan(t.Context(), url)
			if err != nil || number(plan["count"]) != 1 || len(matcher["example.test"]) != 1 {
				t.Errorf("Invalid plan %s, %v", raw(plan), err)
				return
			}
			rule = matcher["example.test"][0]
			title := fmt.Sprint(i)
			results, err := app.radar(t.Context(), Object{"url": url, "title": title}, nil)
			rows := array(results)
			if err != nil || len(rows) != 1 || object(object(object(rows[0])["patch"])["metadata"])["description"] != title+" alice" {
				t.Errorf("Unexpected Radar suggestion %s, %v", raw(results), err)
			}
		}()
	}
	first := <-rules
	for range readers - 1 {
		if rule := <-rules; rule != first {
			t.Error("Concurrent lookups built separate indexes")
		}
	}
	if len(app.radarPlans.entries) != 1 {
		t.Fatal("Page titles changed the URL cache key")
	}
}

func TestRadarCancelledIndexWait(t *testing.T) {
	cat := &catalog{radar: radarIndex{loading: make(chan struct{})}}
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Millisecond)
	defer cancel()
	if _, _, err := cat.radarMatcher(ctx); err != context.DeadlineExceeded {
		t.Fatalf("Waiting for another request ignored cancellation: %v", err)
	}
}

func TestRadarValidationDoesNotDisableFeed(t *testing.T) {
	path := filepath.Join(t.TempDir(), "example.json")
	manifest := []byte(`{"title":"Example","color":"blue","feeds":[{"id":"feed","network":[{"host":"example.test"}],"loader":{"type":"rss","url":"https://example.test/feed"},"radar":[{"id":"broken","match":{"hosts":["example.test"],"paths":["/user{/:id}"]}},{"id":"good","match":{"hosts":["example.test"]}}]}]}`)
	if err := os.WriteFile(path, manifest, 0600); err != nil {
		t.Fatal(err)
	}
	if _, _, err := ValidateSources(t.Context(), path); err == nil || !strings.Contains(err.Error(), "example:feed.radar.0.match.paths.0 has an invalid Radar path") {
		t.Fatalf("Expected precise path diagnostic, got %v", err)
	}
	source := &Source{ID: "example"}
	if err := source.compile(t.Context(), manifest); err != nil {
		t.Fatal(err)
	}
	rules, err := compileRadarRules(t.Context(), source.Feeds["example:feed"].descriptor)
	if err == nil || len(rules) != 1 || rules[0].id != "good" {
		t.Fatal("Expected healthy sibling to survive", rules, err)
	}
}
