package server

import (
	"context"
	"errors"
	"net/http"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"newsnext/server/internal/script"
)

func TestWidgetAndFeedNormalizeTheSameItems(t *testing.T) {
	items := []any{
		Object{"title": []any{"Post"}, "url": "/post", "info": Object{"by": "", "authors": []any{}}},
		Object{"title": []any{Object{"name": "Alice", "icon": ""}}, "url": "/a", "mark": Object{"src": "/m", "label": ""}},
		Object{"title": "Price", "url": "/p", "info": Object{"price": Object{"value": 0, "text": ""}}},
	}
	feed, err := normalizeFeedOutput(t.Context(), Object{"items": items})
	if err != nil || feed.Items[0]["info"] != nil {
		t.Fatalf("Feed normalization: %v, %v", feed, err)
	}
	page := Object{"items": clone(items)}
	if err := prepareWidgetItems(t.Context(), page, widgetLiveCardItems); err != nil {
		t.Fatal(err)
	}
	for i, row := range array(page["items"]) {
		if canonical(object(row)["value"]) != canonical(feed.Items[i]) {
			t.Fatalf("Widget item %d: %s, Feed: %s", i, raw(row), raw(feed.Items[i]))
		}
	}
}

func TestWidgetConcurrentViewChange(t *testing.T) {
	app, dir := widgetTestServer(t, dataWidget(Object{}))
	resources, err := filepath.Abs("../../dist")
	if err != nil {
		t.Fatal(err)
	}
	app.engine = script.New(resources)
	t.Cleanup(app.engine.Close)
	manifest := Object{"title": "Example", "network": []any{Object{"host": "example.org"}},
		"loader": Object{"type": "custom", "load": "./load.js#load"}}
	if err := writePrivateBytes(filepath.Join(dir, "load.js"), []byte(`export const load = (_,ctx) => ctx.fetch("https://example.org/data",{retry:0}).json()`)); err != nil {
		t.Fatal(err)
	}
	started, release := make(chan struct{}, 1), make(chan struct{})
	resume := sync.OnceFunc(func() { close(release) })
	defer func() { resume(); app.widgets.running.wait() }()
	app.httpClient = &http.Client{Transport: requestRoundTripper(func(r *http.Request) (*http.Response, error) {
		started <- struct{}{}
		<-release
		return testHTTPResponse(r.URL.String(), 200, []byte(`{"a":{"items":[{"title":"A","url":"/a"}]},"b":{"items":[{"title":"B","url":"/b"}]}}`)), nil
	})}
	load := func(query string) chan Object {
		t.Helper()
		manifest["view"] = Object{"preset": "live-card", "query": query}
		if err := writePrivate(filepath.Join(dir, "widget.json"), manifest); err != nil {
			t.Fatal(err)
		}
		done := make(chan Object, 1)
		go func() {
			result, err := app.widgets.execute(t.Context(), widgetDataRequest{widgetID: "example"})
			if err != nil {
				t.Error(err)
			}
			done <- object(result)
		}()
		return done
	}
	first := load("a")
	select {
	case <-started:
	case <-first:
		t.Fatal("Loader exited before fetch")
	case <-time.After(5 * time.Second):
		t.Fatal("Loader did not start")
	}
	group := &app.widgets.running
	group.mu.Lock()
	var key string
	for key = range group.pending {
		break
	}
	group.mu.Unlock()
	second := load("b")
	waitForSharedWaiters(t, group, key, 2)
	resume()
	for query, result := range map[string]Object{"a": <-first, "b": <-second} {
		rows := array(object(object(result["data"])[query])["items"])
		if result["liveCardQuery"] != query || len(rows) != 1 || number(object(rows[0])["position"]) != 1 || text(newsValue(object(rows[0]))["url"]) != "/"+query {
			t.Fatalf("Incorrect projection for %s: %s", query, raw(result))
		}
	}
}

func TestWidgetLiveCardPageValidation(t *testing.T) {
	view := Object{"preset": "live-card", "query": "feed"}
	other := Object{"items": []any{Object{"custom": true}}}
	rows := []any{Object{"feedId": "a", "cardId": 1, "value": Object{
		"title": "Article", "url": "/article", "content": Object{"pictures": []any{}},
	}}}
	data := Object{"feed": Object{"items": rows}, "other": other}
	if err := prepareWidgetOutput(t.Context(), view, data); err != nil {
		t.Fatal(err)
	}
	want := Object{"position": 1, "feedId": "a", "value": Object{"title": []any{"Article"}, "url": "/article"}}
	if canonical(rows[0]) != canonical(want) || canonical(other) != `{"items":[{"custom":true}]}` {
		t.Fatalf("Only the selected page should be normalized: %s", raw(data))
	}
	for _, item := range []Object{
		{"title": "No URL"}, {"title": []any{}, "url": "/"},
		{"title": "A", "url": "/", "stats": Object{"likes": -1}},
		{"title": "A", "url": "/", "publishedAt": "yesterday"},
		{"title": "A", "url": "/", "position": 1},
		{"title": "A", "url": "/", "content": Object{"text": "a", "markdown": "b"}},
	} {
		rows[0] = item
		if err := prepareWidgetOutput(t.Context(), view, data); err == nil || !strings.Contains(err.Error(), "items[0]") {
			t.Fatalf("Invalid Widget entry %s: %v", raw(item), err)
		}
	}
	if err := prepareWidgetOutput(t.Context(), Object{"entry": "view.js"}, data); err != nil {
		t.Fatalf("Custom views own their data: %v", err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if err := prepareWidgetOutput(ctx, view, data); !errors.Is(err, context.Canceled) {
		t.Fatalf("Expected cancellation, got %v", err)
	}
}

func TestWidgetCustomDataHasNoReservedPage(t *testing.T) {
	data := Object{"previews": []any{"custom"}, "article": Object{"title": "Title", "url": "/a"}}
	before := canonical(data)
	if err := prepareWidgetOutput(t.Context(), Object{"entry": "view.js"}, data); err != nil || canonical(data) != before {
		t.Fatalf("Custom Widget output changed: %v, %s", err, raw(data))
	}
}

func TestWidgetLiveCardPageLimit(t *testing.T) {
	view := Object{"preset": "live-card"}
	items := make([]any, 500)
	for index := range items {
		items[index] = Object{"title": []any{"Article"}, "url": "/article"}
	}
	if err := prepareWidgetOutput(t.Context(), view, Object{"items": items}); err != nil {
		t.Fatal(err)
	}
	if object(items[499])["position"] != 500 {
		t.Fatal("The last row must be prepared even beyond the Feed limit")
	}
	if err := prepareWidgetOutput(t.Context(), view, Object{"items": append(items, items[0])}); err == nil || !strings.Contains(err.Error(), "500") {
		t.Fatalf("Expected an oversized Widget page to be rejected, got %v", err)
	}
}

func TestWidgetSnapshotRejectsInvalidLiveCardItems(t *testing.T) {
	manifest := dataWidget(Object{})
	manifest["view"] = Object{"preset": "live-card", "query": "feed"}
	app, dir := widgetTestServer(t, manifest)
	result := checkWidgetSnapshot(t, app, dir)
	if object(result)["liveCardQuery"] != "feed" {
		t.Fatal(result)
	}
}

func TestWidgetFileQueryLimit(t *testing.T) {
	app, dir := widgetTestServer(t, dataWidget(Object{}))
	if err := writePrivate(filepath.Join(dir, "data.json"), Object{"items": make([]any, 501)}); err != nil {
		t.Fatal(err)
	}
	if _, err := app.widgets.execute(t.Context(), widgetDataRequest{widgetID: "example"}); err == nil || !strings.Contains(err.Error(), "500") {
		t.Fatalf("Expected the file query limit, got %v", err)
	}
}

func matchesWidgetSnapshot(loaded, saved any) bool {
	if object(loaded)["refreshed"] != true {
		return false
	}
	want := clone(object(loaded))
	want["refreshed"] = false
	return canonical(saved) == canonical(want)
}

// Check the same output contract on refresh, cache reuse and damaged storage.
func checkWidgetSnapshot(t *testing.T, app *Server, dir string) any {
	t.Helper()
	run := func(snapshot bool) (any, error) {
		return app.widgets.execute(t.Context(), widgetDataRequest{widgetID: "example", snapshot: snapshot})
	}
	first, err := run(false)
	if err != nil {
		t.Fatal(err)
	}
	if err := writePrivate(filepath.Join(dir, "data.json"), Object{"items": []any{Object{"title": "No URL"}}}); err != nil {
		t.Fatal(err)
	}
	field := "items[0].value.url"
	if _, err := run(false); err == nil || !strings.Contains(err.Error(), field) {
		t.Fatalf("Invalid refresh passed validation: %v", err)
	}
	if saved, err := run(true); err != nil || !matchesWidgetSnapshot(first, saved) {
		t.Fatalf("Invalid refresh replaced the snapshot: %s %v", raw(saved), err)
	}
	items := "$.feed.items"
	if _, err := app.database.cache.Exec(`UPDATE cache_entries SET value_json=json_remove(value_json, ?)
		WHERE namespace='widget-snapshot:' AND json_type(value_json,?)='array'`, items+"[0].value.url", items); err != nil {
		t.Fatal(err)
	}
	if _, err := run(true); err == nil || !strings.Contains(err.Error(), field) {
		t.Fatalf("Damaged snapshot passed validation: %v", err)
	}
	return first
}

func TestWidgetItemMaterializationPreservesEnvelopes(t *testing.T) {
	item := Object{"title": []any{"Article"}, "url": "https://example.com/article", "content": Object{"text": "Original body"}}
	envelope := Object{"value": item, "feedId": "rss:feed", "metadata": Object{"title": []any{"Source"}}}
	for _, entry := range []Object{item, envelope} {
		result := Object{"items": []any{entry}}
		if err := prepareWidgetItems(t.Context(), result, widgetFileItems); err != nil {
			t.Fatal(err)
		}
		actual := object(array(result["items"])[0])
		if canonical(actual["value"]) != canonical(item) {
			t.Fatalf("Item was lost or double-wrapped: %s", raw(actual))
		}
		if entry["feedId"] != nil && canonical(actual) != canonical(envelope) {
			t.Fatalf("Envelope identity was lost: %s", raw(actual))
		}
		// Passing an already materialized query through a custom loader is idempotent.
		expected := canonical(result)
		if err := prepareWidgetItems(t.Context(), result, widgetFileItems); err != nil || canonical(result) != expected {
			t.Fatalf("Repeated materialization changed items: %v %s", err, raw(result))
		}
	}
}

func TestWidgetEntryOrder(t *testing.T) {
	original := func(feed string, position int) Object {
		return Object{"feedId": feed, "position": position, "value": Object{"title": []any{"Stored"}, "url": "/stored"}}
	}
	for _, tc := range []struct {
		name string
		rows []any
		want []int
	}{
		{"forwarded", []any{original("a", 2), original("a", 7)}, []int{2, 7}},
		{"merged", []any{original("a", 2), original("b", 7)}, []int{1, 2}},
		{"reordered", []any{original("a", 7), original("a", 2)}, []int{1, 2}},
		{"duplicate", []any{original("a", 1), original("a", 1)}, []int{1, 2}},
		{"mixed", []any{original("a", 7), Object{"title": "Fresh", "url": "/fresh"}}, []int{1, 2}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			page := Object{"items": tc.rows}
			for range 2 {
				if err := prepareWidgetOutput(t.Context(), Object{"preset": "live-card", "type": "ranking"}, page); err != nil {
					t.Fatal(err)
				}
				for i, v := range tc.rows {
					row := object(v)
					item := object(row["value"])
					if number(row["position"]) != float64(tc.want[i]) || item["position"] != nil || item["title"] == nil {
						t.Fatalf("incorrect entry: %s", raw(row))
					}
				}
			}
		})
	}
}

func TestWidgetScriptPassThroughSnapshot(t *testing.T) {
	manifest := dataWidget(Object{})
	manifest["view"] = Object{"entry": "view.js"}
	app, directory := widgetTestServer(t, manifest)
	if err := writePrivateBytes(filepath.Join(directory, "view.js"), []byte("export default class {}")); err != nil {
		t.Fatal(err)
	}
	resources, err := filepath.Abs("../../dist")
	if err != nil {
		t.Fatal(err)
	}
	app.engine = script.New(resources)
	t.Cleanup(app.engine.Close)
	if err := writePrivateBytes(filepath.Join(directory, "data.js"), []byte(`export const load = (_, { queries }) => ({ story: queries.feed.items[0] })`)); err != nil {
		t.Fatal(err)
	}
	object(manifest["loader"])["type"] = "custom"
	object(manifest["loader"])["load"] = "./data.js#load"
	if err := writePrivate(filepath.Join(directory, "widget.json"), manifest); err != nil {
		t.Fatal(err)
	}
	item := Object{"title": []any{"Article"}, "url": "https://example.com/article", "content": Object{"text": "Original body"}}
	if err := writePrivate(filepath.Join(directory, "data.json"), Object{"items": []any{item}}); err != nil {
		t.Fatal(err)
	}
	result, err := app.widgets.execute(t.Context(), widgetDataRequest{widgetID: "example"})
	if err != nil {
		t.Fatal(err)
	}
	saved, err := app.widgets.execute(t.Context(), widgetDataRequest{widgetID: "example", snapshot: true})
	if err != nil || !matchesWidgetSnapshot(result, saved) {
		t.Fatalf("Snapshot changed the custom output: %v, %s", err, raw(saved))
	}
	data := object(object(saved)["data"])
	if _, retained := data["feed"]; retained {
		t.Fatal("Widget leaked input-only query into its result")
	}
	entry := object(data["story"])
	if canonical(entry["value"]) != canonical(item) {
		t.Fatalf("Script/snapshot added an envelope: %s", raw(entry))
	}
}

func TestWidgetItemMaterializationRejectsNestedEnvelopes(t *testing.T) {
	for _, value := range []any{nil, "not an item", Object{"value": Object{"url": "https://example.com/article"}}} {
		if err := prepareWidgetItems(t.Context(), Object{"items": []any{Object{"value": value}}}, widgetFileItems); err == nil {
			t.Fatalf("Accepted an invalid item envelope: %s", raw(value))
		}
	}
}
