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
	"newsnext/server/internal/requestpolicy"
	"newsnext/server/internal/script"
)

func TestFeedExecutionBoundaries(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := script.New(resources)
	defer engine.Close()
	for _, test := range []struct {
		kind, loader, body string
		fetches            int
	}{
		{"custom", `{"type":"custom","load":"./loaders.js#loadFeed"}`, "", 0},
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
				entry := filepath.Join(directory, "loaders.js")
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
				// Only custom loaders can reach the VM. The complete catalog must
				// validate every Feed, including templates in unrelated entries.
				if count > 1 {
					source := &Source{ID: "example"}
					if err := source.compile(t.Context(), raw(definition)); err == nil || !strings.Contains(err.Error(), "item") {
						t.Fatalf("Catalog skipped validation of other Feeds: %v", err)
					}
				}
				for _, sibling := range feeds[1:] {
					delete(object(sibling), "metadata")
				}
				input := Object{"sourceId": "example", "source": definition, "feedKey": "feed"}
				var runtime *script.Engine
				if test.kind == "custom" {
					runtime = engine
				}
				fetches := 0
				host := script.Host{RSS: parseRSS, Fetch: requestpolicy.Standard(func(request *http.Request) (*http.Response, error) {
					fetches++
					return testHTTPResponse("https://example.test/feed", 200, []byte(test.body)), nil
				})}
				output, err := testSourceLoad(t.Context(), runtime, input, directory, host)
				if err != nil {
					t.Fatal(err)
				}
				load, err := finalizeFeedCollection(context.Background(), nil, Object{}, output.Data)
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
				if test.kind != "custom" && len(output.Dependencies) != 0 {
					t.Fatal("Native loader imported a script")
				}
			})
		}
	}
}

func TestCollectedFeedResultLimit(t *testing.T) {
	_, err := finalizeFeedCollection(context.Background(), nil, Object{}, Object{"items": []any{Object{"title": "Post", "url": "/post", "content": Object{"text": strings.Repeat("x", 16<<20)}}}})
	if err == nil || !strings.Contains(err.Error(), "exceeds 16 MiB") {
		t.Fatalf("Collection size limit was lost: %v", err)
	}
}

func TestCollectedFeedGetterError(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := script.New(resources)
	defer engine.Close()
	directory := t.TempDir()
	entry := filepath.Join(directory, "source.js")
	code := `export async function loadFeed(){return {items:[{title:'Post',url:'/post',stats:{get likes(){throw Object.assign(new Error('Login required'),{code:'SOURCE_LOGIN_REQUIRED',loginUrl:'https://example.test/login'})}}}]}}`
	if err := os.WriteFile(entry, []byte(code), 0600); err != nil {
		t.Fatal(err)
	}
	_, err := testSourceLoad(context.Background(), engine, Object{"sourceId": "example", "source": Object{"title": "Example", "color": "blue", "feeds": []any{Object{"id": "feed", "network": []any{}, "loader": Object{"type": "custom", "load": "./source.js#loadFeed"}}}}, "feedKey": "feed"}, directory, script.Host{})
	failure, ok := err.(*script.Error)
	if !ok || failure.Code != "SOURCE_LOGIN_REQUIRED" || failure.Message != "Login required" || failure.LoginURL != "https://example.test/login" {
		t.Fatalf("Structured capture error lost: %#v", err)
	}
}

func testSourceLoad(ctx context.Context, engine *script.Engine, input Object, directory string, host script.Host) (script.Result, error) {
	source := &Source{ID: text(input["sourceId"]), Directory: directory}
	if err := source.compile(ctx, raw(input["source"])); err != nil {
		return script.Result{}, err
	}
	plan := source.Feeds[source.ID+":"+text(input["feedKey"])]
	return plan.run(ctx, engine, source, object(input["params"]), nil, host, nil, nil)
}
