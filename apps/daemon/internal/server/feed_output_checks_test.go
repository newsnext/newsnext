package server

import (
	"fmt"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/MoeForge/moego/json"
)

func liveCardOutputFixture() Object {
	return Object{
		"id": "card", "inputKey": "", "revision": int64(1), "refreshed": false, "definitionStatus": "available",
		"feed":     Object{"id": "example:feed", "source": Object{"title": "Example", "color": "slate"}, "version": float64(2)},
		"metadata": Object{"title": []any{"Example", Object{"name": "Alice"}}},
		"content": Object{
			"kind": "ranking", "params": Object{}, "feedVersion": 2, "fetchedAt": now(), "blockedCount": 1,
			"items": []FeedEntry{{Position: 2, Value: json.RawMessage(` {"title":["Example"],"url":"https://example.test"} `)}},
		},
	}
}

func assertOutputParity(t *testing.T, name string, result any, valid bool) {
	t.Helper()
	expected := validateOutput(name, jsonValueForSchema(result))
	if (expected == nil) != valid {
		t.Fatalf("%s: expected valid=%t, schema error=%v", name, valid, expected)
	}
	if got := validateOutput(name, schemaInput(result)); (got == nil) != valid {
		t.Fatalf("%s: got %v, expected %v", name, got, expected)
	}
}

func TestLiveCardOutputParity(t *testing.T) {
	check := func(name string, result any, valid bool) {
		t.Helper()
		assertOutputParity(t, name, result, valid)
	}
	for _, name := range []string{"liveCard.readSnapshot", "liveCard.load"} {
		result := liveCardOutputFixture()
		check(name, result, true)
		check(name, jsonValueForSchema(result), true) // already decoded entries
		content := object(result["content"])
		for _, obj := range []Object{result, object(result["feed"]), content} {
			obj["extra"] = true
			check(name, result, false)
			delete(obj, "extra")
			for key, saved := range obj {
				delete(obj, key)
				check(name, result, key == "metadata" || key == "blockedCount")
				obj[key] = nil
				check(name, result, key == "content" || key == "feed")
				obj[key] = saved
			}
		}
		for _, bad := range []any{[]FeedEntry(nil), []FeedEntry{{Position: 0, Value: json.RawMessage(`{"title":["Post"],"url":"/a"}`)}}, []FeedEntry{{Position: 1}}} {
			content["items"] = bad
			check(name, result, false)
		}
		for _, raw := range []string{"null", "[]", "{", "{}", `{"title":["Post"]}`, `{"title":"Post","url":"/a"}`, "{}{}", `{"nested":null} trailing`} {
			content["items"] = []FeedEntry{{Position: 1, Value: json.RawMessage(raw)}}
			check(name, result, false)
		}
		content["items"] = []FeedEntry{}
		check(name, result, true)
		content["blockedCount"] = 0
		check(name, result, false)
		result["content"], result["feed"], result["definitionStatus"] = nil, nil, "pending"
		check(name, result, true)
		result["definitionStatus"] = "other"
		check(name, result, false)
	}
	const name = "liveCard.readSummaries"
	summary := liveCardOutputFixture()
	check(name, []any{summary}, false)
	delete(summary, "content")
	delete(summary, "refreshed")
	check(name, []any{summary}, true)
	check(name, []any{}, true)
	check(name, []any(nil), false)
	check(name, []any{summary, nil}, false)
	for _, bad := range []any{Object(nil), Object{"value": math.Inf(1)}, Object{"value": make(chan int)}} {
		summary["metadata"] = bad
		check(name, []any{summary}, false)
	}
}

func TestStoredItemsChecks(t *testing.T) {
	item := json.RawMessage(`{"title":["A"],"url":"/a"}`)
	check := func(valid bool, items ...json.RawMessage) {
		t.Helper()
		if err := validateStoredItems(t.Context(), items); (err == nil) != valid {
			t.Fatalf("expected valid=%t, got %v for %s", valid, err, items)
		}
	}
	check(false)
	check(true, []json.RawMessage{}...)
	check(true, item)
	index := strings.Index(string(item), "url")
	item[index] = 'x'
	check(false, item)
	item[index] = 'u'
	check(true, item)
	check(false, item[:index], item[index:])
	large := raw(Object{"title": []any{"News"}, "url": "/a", "content": Object{"text": strings.Repeat("x", 4000)}})
	check(true, large)
	large[strings.Index(string(large), "url")] = 'x'
	check(false, large)
	for _, value := range []string{
		"null", "[]", "{", "{}", `{"title":["Post"]}`, `{"title":"Post","url":"/a"}`, "{}{}", `{"nested":null} trailing`,
		`{"title":["A"],"url":"/a","stats":{"likes":-1}}`,
		`{"title":["A"],"url":"/a","info":{"constructor":1}}`,
		`{"title":["A"],"url":"/a","content":{"markdown":"a","text":"b"}}`,
		`{"title":["A"],"url":"/a","content":{"text":""}}`,
		`{"title":["A"],"url":"/a","content":{"markdown":""}}`,
		`{"title":["A"],"url":"/a","content":{"thumbnail":""}}`,
		`{"title":["A"],"url":"/a","content":{"html":"raw"}}`,
		`{"title":[{"name":" "}],"url":"/a"}`,
	} {
		check(false, json.RawMessage(value))
	}
	check(true, json.RawMessage(`{"title":["A"],"url":"/a","content":{"thumbnail":"cover"},"stats":{"score":-1}}`))
	check(true, json.RawMessage(`{"title":["A"],"url":"/a","content":{"text":"\n","thumbnail":"💡"}}`))
}

func TestFeedLoadOutputParity(t *testing.T) {
	server := &Server{}
	load, err := finalizeFeedCollection(t.Context(), Object{"id": "demo:feed", "version": 2, "source": Object{"title": "Example", "color": "slate"}, "network": []any{}}, Object{},
		Object{"items": []any{Object{"title": "Example", "url": "https://example.test"}}})
	if err != nil {
		t.Fatal(err)
	}
	response, err := server.outputFeed(load, nil)
	if err != nil {
		t.Fatal(err)
	}
	result := jsonValue(response)
	if response.Content.Kind != "list" || len(response.Content.Items) != 1 || response.Content.Items[0].Position != 1 {
		t.Fatalf("incorrect typed Feed result: %s", raw(response))
	}
	check := func(valid bool) {
		t.Helper()
		assertOutputParity(t, "feed.load", result, valid)
	}
	check(true)
	body := object(result["content"])
	body["blockedCount"], body["metadata"], body["defaultedFields"] = 1, Object{}, []string{"title"}
	check(true)
	for _, obj := range []Object{result, body} {
		obj["extra"] = true
		check(false)
		delete(obj, "extra")
		for key, saved := range obj {
			delete(obj, key)
			check(key == "blockedCount" || key == "metadata" || key == "defaultedFields")
			obj[key] = nil
			check(false)
			obj[key] = saved
		}
	}
	body["defaultedFields"] = []any{"title"}
	check(true)
	for _, fields := range []any{[]string(nil), []string{"unknown"}, []any{1}} {
		body["defaultedFields"] = fields
		check(false)
	}
	delete(body, "defaultedFields")
	result["refreshed"] = 1
	check(false)
}

func TestFeedLoadDynamicFields(t *testing.T) {
	s := &Server{}
	load, err := finalizeFeedCollection(t.Context(), Object{
		"id": "demo:empty", "version": 1, "network": []any{},
		"source": Object{"title": "Example", "color": "slate"},
	}, Object{}, Object{"items": []any{}, "allowEmpty": true})
	if err != nil {
		t.Fatal(err)
	}
	response, err := s.outputFeed(load, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := validateOutput("feed.load", jsonValue(response)); err != nil || response.Content.Items == nil {
		t.Fatalf("empty result must retain an array: %s, %v", raw(response), err)
	}
	for _, change := range []func(*Load){
		func(l *Load) { l.Params = nil },
		func(l *Load) { l.Params = Object{"bad": math.Inf(1)} },
		func(l *Load) { l.Result.Feed = Object{"id": "demo:invalid"} },
		func(l *Load) { l.Result.Metadata = Object{"title": "raw"} },
		func(l *Load) { l.Result.DefaultedFields = []string{"unknown"} },
	} {
		bad := load
		change(&bad)
		response, err := s.outputFeed(bad, nil)
		if err == nil && validateOutput("feed.load", jsonValueForSchema(response)) == nil {
			t.Fatalf("invalid dynamic fields satisfied the public contract: %+v", bad)
		}
	}
}

func TestFeedLoadCacheBoundary(t *testing.T) {
	s := builtinRSSTestServer(t)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, "<rss><channel><title>News</title><item><title>Post</title><link>https://example.test/1</link></item></channel></rss>")
	}))
	defer upstream.Close()
	ctx := t.Context()
	input := Object{"feedId": rssFeedID, "params": Object{"url": upstream.URL, "type": "list"}}
	for _, cached := range []bool{false, true, true} {
		result, err := s.dispatch(ctx, "feed.load", input)
		if err != nil {
			t.Fatal(err)
		}
		response, ok := result.(*feedLoadResponse)
		if !ok || response.Refreshed == cached || len(response.Content.Items) != 1 {
			t.Fatalf("unexpected Feed response: %s", raw(result))
		}
		if err := validateOutput("feed.load", jsonValue(result)); err != nil {
			t.Fatal(err)
		}
	}
	for path, value := range map[string]string{"feed.source.color": "42", "metadata.title": "42", "defaultedFields": `["unknown"]`} {
		if _, err := s.database.cache.ExecContext(ctx, "UPDATE cache_entries SET value_json=json_set(value_json,?,json(?)) WHERE namespace='app-feed'", "$.load.result."+path, value); err != nil {
			t.Fatal(err)
		}
		if _, err := s.dispatch(ctx, "feed.load", input); err == nil {
			t.Fatalf("accepted corrupt cached %s", path)
		}
		if _, err := s.database.cache.ExecContext(ctx, "DELETE FROM cache_entries WHERE namespace='app-feed'"); err != nil {
			t.Fatal(err)
		}
		if _, err := s.dispatch(ctx, "feed.load", input); err != nil {
			t.Fatal(err)
		}
	}
	// Shorthand is legal for raw loader input only. A stored item has already
	// been normalized, and must be rejected before any filtering can hide it.
	setNewsRules(t, s, Object{"scope": "all", "field": "title", "text": "Post"})
	if _, err := s.database.cache.ExecContext(ctx, "UPDATE cache_entries SET value_json=json_set(value_json,'$.load.result.items[0].title','Post') WHERE namespace='app-feed'"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.dispatch(ctx, "feed.load", input); err == nil || !strings.Contains(err.Error(), "items[0]") {
		t.Fatalf("changed cache bytes escaped validation: %v", err)
	}
}

func TestDirectSchemaOutputParity(t *testing.T) {
	for _, name := range []string{"feed.get", "source.get"} {
		for _, v := range []any{Object{}, Object{"feeds": []any{Object{}}}, Object(nil), Object{"x": math.Inf(1)}, []any{}} {
			assertOutputParity(t, name, v, false)
		}
	}
	for _, name := range []string{"liveWidget.load", "liveWidget.readSnapshot"} {
		assertOutputParity(t, name, nil, name == "liveWidget.readSnapshot")
		result := newsOutput{}.widget(Object{}, nil, false, now())
		assertOutputParity(t, name, result, true)
		delete(result, "data")
		assertOutputParity(t, name, result, false)
		result["data"] = json.RawMessage(`{"title":"Example"}`)
		assertOutputParity(t, name, result, true)
		result["data"] = []any{Object{"title": "Example"}}
		result["refreshError"] = "failed"
		assertOutputParity(t, name, result, false)
		result["refreshError"] = "WIDGET_REFRESH_FAILED"
		assertOutputParity(t, name, result, true)
		result["blockedCount"] = 0
		assertOutputParity(t, name, result, false)
	}
}

func BenchmarkActionOutput(b *testing.B) {
	if err := initializeContracts(); err != nil {
		b.Fatal(err)
	}
	for _, size := range []int{0, 4000} {
		items := make([]json.RawMessage, 50)
		for i := range items {
			item := Object{"title": []any{fmt.Sprintf("Article %d", i)}, "url": fmt.Sprintf("https://example.test/%d", i)}
			if size > 0 {
				item["content"] = Object{"text": strings.Repeat("a", size)}
			}
			items[i] = raw(item)
		}
		feed := Object{"id": "example:feed", "version": 2, "network": []any{}, "metadata": Object{}, "source": Object{"title": "Example", "color": "blue"}}
		load := Load{FetchedAt: now(), LoadedAt: now(), Params: Object{}, Result: FeedResult{
			Feed: feed, Metadata: Object{"type": "ranking"}, Items: items,
		}}
		b.Run(fmt.Sprintf("card-50x%d", size), func(b *testing.B) {
			server := &Server{}
			card := Card{FeedID: "example:feed"}
			for b.Loop() {
				view, err := cardReadState(b.Context(), "card", card, load.Result.Feed, false, &cardSnapshot{Load: load}, 1)
				if err != nil {
					b.Fatal(err)
				}
				if _, err := marshal(server.projectCard(view, card)); err != nil {
					b.Fatal(err)
				}
			}
		})
		b.Run(fmt.Sprintf("feed-50x%d", size), func(b *testing.B) {
			server := &Server{}
			encoded := raw(sharedLoad{Load: load})
			for _, cached := range []bool{false, true} {
				b.Run(fmt.Sprintf("cached=%t", cached), func(b *testing.B) {
					b.ReportAllocs()
					for b.Loop() {
						current := load
						if cached {
							var stored sharedLoad
							if err := json.UnmarshalNoCopy(encoded, &stored); err != nil {
								b.Fatal(err)
							}
							current = stored.Load
							if err := validateCachedFeed(b.Context(), current.Result); err != nil {
								b.Fatal(err)
							}
							current.Cached = true
						}
						if _, err := server.outputFeed(current, nil); err != nil {
							b.Fatal(err)
						}
					}
				})
			}
		})
	}
}
