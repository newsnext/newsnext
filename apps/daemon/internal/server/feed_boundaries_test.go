package server

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/MoeForge/moego/json"
	"newsnext/server/internal/script"
)

func TestFeedExecutionBoundaries(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	// Instrument the private test resources, keeping production manifests static.
	instrumented := t.TempDir()
	files, err := filepath.Glob(filepath.Join(resources, "*.js"))
	if err != nil {
		t.Fatal(err)
	}
	for _, path := range files {
		body, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if filepath.Base(path) == "source-executor.js" {
			body = append([]byte(`const native=__newsnextProcessing.extractHtml;__newsnextProcessing.extractHtml=(...args)=>{console.log('native HTML extraction');return native(...args)};`), body...)
		}
		if err := os.WriteFile(filepath.Join(instrumented, filepath.Base(path)), body, 0600); err != nil {
			t.Fatal(err)
		}
	}
	engine := script.New(instrumented)
	defer engine.Close()
	for _, test := range []struct {
		kind, loader, body string
		fetches            int
	}{
		{"custom", `{"type":"custom","load":"./loaders.mjs#loadFeed"}`, "", 0},
		{"json", `{"type":"json","url":"/feed","items":"rows","fields":{"title":"title","url":"url"}}`, `{"rows":[{"title":"Post","url":"/post"}]}`, 1},
		{"embedded-json", `{"type":"json","url":"/feed","embeddedJson":{"select":"script#data"},"items":"rows","fields":{"title":"title","url":"url"}}`, `<svg><path/></svg><script id='data'>{"rows":[{"title":"Post","url":"/post"}]}</script><script id='data'>invalid</script>`, 1},
		{"embedded-json-attribute", `{"type":"json","url":"/feed","embeddedJson":{"select":".data","attr":"data-json"},"items":"rows","fields":{"title":"title","url":"url"}}`, `<div class='data' data-json='{&quot;rows&quot;:[{&quot;title&quot;:&quot;Post&quot;,&quot;url&quot;:&quot;/post&quot;}]}'></div>`, 1},
		{"embedded-json-fallback", `{"type":"json","url":"/feed","embeddedJson":{"select":"script:first"},"items":"rows","fields":{"title":"title","url":"url"}}`, `<script>{"rows":[{"title":"Post","url":"/post"}]}</script>`, 1},
		{"html", `{"type":"html","url":"/feed","items":"article","fields":{"title":"h2","url":{"select":"a","attr":"href"}}}`, `<article><h2>Post</h2><a href='/post'>Link</a></article>`, 1},
		{"html-relative-svg", `{"type":"html","url":"/feed","items":"article","fields":{"title":">h2 a","url":{"select":">h2 a","attr":"href"}}}`, `<header><svg><path/></svg></header><article><h2><a href='/post'><svg><path/></svg>Post</a></h2><div><h2><a href='/nested'>Nested</a></h2></div></article>`, 1},
		{"html-selector-fallback", `{"type":"html","url":"/feed","items":"article:first","fields":{"title":"h2","url":{"select":"a","attr":"href"}}}`, `<article><h2>Post</h2><a href='/post'>Link</a></article>`, 1},
		{"html-parser-fallback", `{"type":"html","url":"/feed","items":"table > tr","fields":{"title":".title","url":{"select":"a","attr":"href"}}}`, `<table><tr><td class='title'>Post</td><td><a href='/post'>Link</a></td></tr></table>`, 1},
		{"rss", `{"type":"rss","url":"/feed"}`, `<feed><entry><title>Post</title><link href='/post'/></entry></feed>`, 1},
	} {
		for _, count := range []int{1, 16, 64} {
			t.Run(fmt.Sprintf("%s/feeds=%d", test.kind, count), func(t *testing.T) {
				directory := t.TempDir()
				entry := filepath.Join(directory, "loaders.mjs")
				if err := os.WriteFile(entry, []byte(`export async function loadFeed(){return {items:[{title:'Post',url:'/post'}]}}`), 0600); err != nil {
					t.Fatal(err)
				}
				var loader Object
				if err := json.Unmarshal([]byte(test.loader), &loader); err != nil {
					t.Fatal(err)
				}
				feeds := []any{Object{"use": []string{"common"}, "id": "feed", "network": []any{}, "loader": loader}}
				for index := 1; index < count; index++ {
					// Valid manifest, deliberately invalid at unrelated Feed template compilation.
					feeds = append(feeds, Object{"use": []string{"common"}, "id": fmt.Sprintf("other_%d", index), "network": []any{}, "metadata": Object{"title": "{{ item }}"}, "loader": Object{"type": "rss", "url": "/other"}})
				}
				definition := Object{"baseUrl": "https://example.test/", "title": "Example", "color": "blue", "snippets": Object{"common": Object{}}, "feeds": feeds}
				input := Object{"sourceId": "example", "source": definition, "modules": Object{"./loaders.mjs": entry}, "feedKey": "feed"}
				fetches := 0
				host := script.Host{RSS: parseRSS, Fetch: func(request *http.Request) (*http.Response, error) {
					fetches++
					return testHTTPResponse("https://example.test/feed", 200, []byte(test.body)), nil
				}}
				output, err := engine.Run(context.Background(), "load", input, directory, host, nil)
				if err != nil {
					t.Fatal(err)
				}
				load, err := finalizeFeedCollection(context.Background(), output.Collected)
				if err != nil || len(load.Result.Items) != 1 {
					t.Fatalf("Invalid collection: %v", err)
				}
				expectedURL := "https://example.test/post"
				if test.kind == "custom" {
					expectedURL = "/post"
				}
				if item := object(load.Result.Items[0]); feedText(item["title"]) != "Post" || item["url"] != expectedURL {
					t.Fatalf("Collection fields changed: %s", raw(item))
				}
				if fetches != test.fetches {
					t.Fatalf("Bridge count: fetch=%d, want %d", fetches, test.fetches)
				}
				wantExtractions := 0
				if strings.HasPrefix(test.kind, "html") || strings.HasPrefix(test.kind, "embedded-json") {
					wantExtractions = 1
				}
				if calls := strings.Count(output.Stdout, "native HTML extraction\n"); calls != wantExtractions {
					t.Fatalf("HTML host call count: %d, want %d", calls, wantExtractions)
				}
				if count > 1 {
					_, err := engine.Run(context.Background(), "catalog", Object{"sourceId": "example", "source": definition}, directory, host, nil)
					if err == nil || !strings.Contains(err.Error(), "item") {
						t.Fatalf("Catalog skipped validation of other Feeds: %v", err)
					}
				}
			})
		}
	}
}

func TestCollectedFeedResultLimit(t *testing.T) {
	_, err := finalizeFeedCollection(context.Background(), Object{"result": Object{"items": []any{Object{"title": "Post", "url": "/post", "content": Object{"text": strings.Repeat("x", 16<<20)}}}}})
	if err == nil || !strings.Contains(err.Error(), "exceeds 16 MiB") {
		t.Fatalf("Collection size limit was lost: %v", err)
	}
}

func TestCollectedFeedGetterError(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := script.New(resources)
	defer engine.Close()
	directory := t.TempDir()
	entry := filepath.Join(directory, "source.mjs")
	code := `export async function loadFeed(){return {items:[{title:'Post',url:'/post',stats:{get likes(){throw Object.assign(new Error('Login required'),{code:'SOURCE_LOGIN_REQUIRED',loginUrl:'https://example.test/login'})}}}]}}`
	if err := os.WriteFile(entry, []byte(code), 0600); err != nil {
		t.Fatal(err)
	}
	_, err := engine.Run(context.Background(), "load", Object{"sourceId": "example", "source": Object{"title": "Example", "color": "blue", "feeds": []any{Object{"id": "feed", "network": []any{}, "loader": Object{"type": "custom", "load": "./source.mjs#loadFeed"}}}}, "modules": Object{"./source.mjs": entry}, "feedKey": "feed"}, directory, script.Host{}, nil)
	failure, ok := err.(*script.Error)
	if !ok || failure.Code != "SOURCE_LOGIN_REQUIRED" || failure.Message != "Login required" || failure.LoginURL != "https://example.test/login" {
		t.Fatalf("Structured capture error lost: %#v", err)
	}
}
