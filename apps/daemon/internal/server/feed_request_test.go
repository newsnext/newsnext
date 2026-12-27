package server

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/MoeForge/moego/json"
	"newsnext/server/internal/requestpolicy"
	"newsnext/server/internal/script"
)

func TestNativeDeclarativeRequests(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := script.New(resources)
	defer engine.Close()
	const expectedURL = "https://example.com/api?keep=+%7E&old=a%2Fb+%E4%B8%AD&2=two&zebra=last"
	const body = `{"rows":[{"title":"POST","url":"/post","views":"0","body":"<p>Body</p>"}]}`
	for _, customRequest := range []bool{false, true} {
		t.Run(fmt.Sprintf("customRequest=%t", customRequest), func(t *testing.T) {
			directory := t.TempDir()
			definition := Object{"baseUrl": "https://example.com/news/", "title": "Example", "color": "blue", "snippets": Object{"common": Object{
				"params": Object{"id": Object{"type": "text", "title": "ID", "default": "default"}},
				"loader": Object{"type": "json", "url": "/api?keep=%20~&old=1&old=2", "items": "rows", "fields": Object{
					"title": "title", "url": "url", "stats": Object{"views": "views"}, "content": Object{"html": "body"},
				}, "fetchOptions": Object{"method": "POST", "headers": Object{"x-id": "{{ feed.params.id | url_query }}"}, "json": Object{"enabled": "{{ false }}", "count": "{{ 0 }}"}}},
			}}, "feeds": []any{Object{"use": []string{"common"}, "id": "feed", "network": []any{}, "loader": Object{
				"query":  Object{"old": "{{ feed.params.id }}", "2": "two", "zebra": "last"},
				"fields": Object{"title": Object{"select": "title", "transform": "lowercase"}},
			}}}}
			input := Object{"sourceId": "example", "feedKey": "feed", "params": Object{"id": "a/b 中"}}
			if customRequest {
				entry := filepath.Join(directory, "source.js")
				code := "export function requestFeed(params,ctx) {if(params.id !== 'a/b 中' || 'url' in ctx) throw Error('request context changed'); return new Response(" + string(raw(body)) + ",{headers:{'content-type':'application/json'}})}"
				if err := os.WriteFile(entry, []byte(code), 0600); err != nil {
					t.Fatal(err)
				}
				loader := object(object(object(definition["snippets"])["common"])["loader"])
				object(array(definition["feeds"])[0])["omit"] = []string{"loader.url", "loader.query", "loader.fetchOptions"}
				loader["request"] = "./source.js#requestFeed"
			}
			input["source"] = definition
			fetches := 0
			bridge := script.Host{Fetch: requestpolicy.Standard(func(request *http.Request) (*http.Response, error) {
				fetches++
				if request.URL.String() != expectedURL || request.Method != "POST" {
					return nil, fmt.Errorf("Unexpected request: %s %s", request.Method, request.URL)
				}
				data, err := io.ReadAll(request.Body)
				if err != nil || canonical(json.RawMessage(data)) != canonical(Object{"enabled": false, "count": 0}) {
					return nil, fmt.Errorf("JSON body types changed: %s", data)
				}
				return testHTTPResponse(expectedURL, 200, []byte(body)), nil
			})}
			output, err := testSourceLoad(context.Background(), engine, input, directory, bridge)
			if err != nil {
				t.Fatal(err)
			}
			load, err := finalizeFeedCollection(context.Background(), nil, object(input["params"]), output.Data)
			if err != nil || len(load.Result.Items) != 1 {
				t.Fatalf("Invalid native result: %v", err)
			}

			item := jsonValue(load.Result.Items[0])
			if canonical(item) != canonical(Object{"title": []any{"post"}, "url": "https://example.com/post", "stats": Object{"views": 0}, "content": Object{"markdown": "Body"}}) {
				t.Fatalf("JSON extraction or normalization changed: %s", raw(item))
			}
			if (!customRequest && fetches != 1) || (customRequest && fetches != 0) {
				t.Fatalf("Native request/output path repeated or skipped work: fetches=%d", fetches)
			}
		})
	}
}

func TestRSSRequestInputs(t *testing.T) {
	resources, err := filepath.Abs("../../dist")
	if err != nil {
		t.Fatal(err)
	}
	engine := script.New(resources)
	defer engine.Close()
	dir := t.TempDir()
	const xml = "<rss version='2.0'><channel><title>Feed</title><item><title>One</title><link>https://example.test/one</link></item></channel></rss>"
	const endpoint = "https://example.test/feed?page=2"
	module := filepath.Join(dir, "request.js")
	if err := os.WriteFile(module, []byte(`export function read(params, ctx) {
 if ("url" in ctx || ctx.resolveUrl("/feed") !== "https://example.test/feed" || typeof ctx.exec !== "function") throw new Error("Unexpected request context")
 return new Response("`+xml+`")
 }`), 0600); err != nil {
		t.Fatal(err)
	}
	for _, callback := range []bool{false, true} {
		loader := Object{"type": "rss", "url": "/feed", "query": Object{"page": 2}}
		if callback {
			loader = Object{"type": "rss", "request": "./request.js#read"}
		} else {
			loader["fetchOptions"] = Object{"headers": Object{"X-Example": "yes"}}
		}
		source := Object{"title": "Test", "color": "blue", "baseUrl": "https://example.test/", "feeds": []any{Object{"id": "feed", "network": []any{}, "loader": loader}}}
		calls := 0
		host := script.Host{RSS: parseRSS, Fetch: requestpolicy.Standard(func(r *http.Request) (*http.Response, error) {
			calls++
			if r.URL.String() != endpoint || r.Header.Get("X-Example") != "yes" {
				return nil, fmt.Errorf("RSS options lost")
			}
			return testHTTPResponse(endpoint, 200, []byte(xml)), nil
		})}
		result, err := testSourceLoad(t.Context(), engine, Object{"sourceId": "example", "source": source, "feedKey": "feed"}, dir, host)
		if err != nil {
			t.Fatal(err)
		}
		load, err := finalizeFeedCollection(t.Context(), nil, Object{}, result.Data)
		if err != nil || len(load.Result.Items) != 1 || object(load.Result.Items[0])["url"] != "https://example.test/one" || calls != map[bool]int{true: 0, false: 1}[callback] {
			t.Fatal(callback, calls, err)
		}
	}
}

func TestNativeSourcePlanRevisionAndIsolation(t *testing.T) {
	cat := testCatalog(t)
	path := filepath.Join(cat.config.Sources, "example.json")
	const definition = `{
		"title":"Example","color":"blue","baseUrl":"https://example.test/",
		"snippets":{
			"_":{"network":[{"host":"example.test"}],"loader":{"type":"json","url":"/input","query":{"z":1,"t":0}}},
			"extra":{"loader":{"query":{"k":3,"t":2}}}
		},
		"feeds":[{"id":"news","use":["extra"],"params":{"owner":{"type":"text","title":"Owner","default":"me"}},
			"loader":{"query":{"a":4,"q":"{{ feed.params.owner }}"},"items":"rows",
			"fields":{"title":{"select":"title","template":"{{ feed.params.owner }} {{ field.value }}"},"url":{"template":"{{ request.url }}"}}}
		}]
	}`
	if err := os.WriteFile(path, []byte(definition), 0600); err != nil {
		t.Fatal(err)
	}
	if err := cat.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	resolve := func() *Source {
		t.Helper()
		s, err := cat.Resolve(t.Context(), "example")
		if err != nil || s == nil || s.Feeds["example:news"] == nil {
			t.Fatalf("Missing native plan: %v", err)
		}
		return s
	}
	source := resolve()
	if resolve().Feeds["example:news"] != source.Feeds["example:news"] {
		t.Fatal("Unchanged Source recompiled")
	}
	service := Server{catalog: cat, httpClient: &http.Client{Transport: requestRoundTripper(func(r *http.Request) (*http.Response, error) {
		return testHTTPResponse(r.URL.String(), 200, []byte(`{"rows":[{"title":"news","other":"updated"}]}`)), nil
	})}}
	check := func(s *Source, owner, title string) {
		load, err := service.executeFeed(t.Context(), s.execution("news"), Object{"owner": owner}, nil, nil)
		if err != nil || len(load.Result.Items) != 1 {
			t.Errorf("Loading %q: %v", owner, err)
			return
		}
		item := object(load.Result.Items[0])
		if feedText(item["title"]) != owner+" "+title || item["url"] != "https://example.test/input?z=1&t=2&k=3&a=4&q="+owner {
			t.Errorf("Wrong output for %s: %v", owner, item)
		}
	}
	var group sync.WaitGroup
	for i := range 24 {
		group.Go(func() { check(source, fmt.Sprint(i), "news") })
	}
	group.Wait()
	update := strings.Replace(definition, `"select":"title"`, `"select":"other"`, 1)
	if err := os.WriteFile(path, []byte(update), 0600); err != nil {
		t.Fatal(err)
	}
	changed := resolve()
	if changed.Feeds["example:news"] == source.Feeds["example:news"] || changed.Revision == source.Revision {
		t.Fatal("Changed definition reused the old plan")
	}
	check(changed, "me", "updated")
	if _, err := service.executeFeed(t.Context(), source.execution("news"), Object{"owner": "me"}, nil, nil); err == nil || errorValue(err).Code != "ABORTED" {
		t.Fatalf("Accepted a stale result: %v", err)
	}
}

func TestRequestPreservesResponseBytes(t *testing.T) {
	dir := t.TempDir()
	resources, _ := filepath.Abs("../../dist")
	engine := script.New(resources)
	defer engine.Close()
	const module = `export function read() {
		const bytes = new TextEncoder().encode("<article><h2>Caf?</h2><a href='/article'>Link</a></article>")
		bytes[bytes.indexOf(63)] = 0xe9
		return new Response(bytes)
	}`
	if err := os.WriteFile(filepath.Join(dir, "read.js"), []byte(module), 0600); err != nil {
		t.Fatal(err)
	}
	loader := Object{"type": "html", "request": "./read.js#read", "decoding": "windows-1252", "items": "article",
		"fields": Object{"title": "h2", "url": Object{"select": "a", "attr": "href"}}}
	definition := Object{"title": "Example", "color": "blue", "baseUrl": "https://example.test/", "feeds": []any{Object{"id": "news", "network": []any{}, "loader": loader}}}
	out, err := testSourceLoad(t.Context(), engine, Object{"sourceId": "example", "feedKey": "news", "source": definition}, dir, script.Host{})
	if err != nil {
		t.Fatal(err)
	}
	load, err := finalizeFeedCollection(t.Context(), nil, Object{}, out.Data)
	if err != nil || len(load.Result.Items) != 1 || feedText(object(load.Result.Items[0])["title"]) != "Café" {
		t.Fatalf("Lost response bytes: %s %v", raw(load), err)
	}
}
