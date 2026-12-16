package server

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
	"newsnext/server/internal/script"
)

func TestCardReadsWithOccupiedScriptSlots(t *testing.T) {
	resources, err := filepath.Abs("../../dist")
	if err != nil {
		t.Fatal(err)
	}
	engine := script.New(resources)
	holding, release := context.WithCancel(context.Background())
	var workers sync.WaitGroup
	t.Cleanup(func() { release(); engine.Close(); workers.Wait() })
	ready := make(chan struct{}, 4)
	for range 4 {
		workers.Go(func() {
			_, err := engine.Run(holding, "execute", Object{"kind": "eval", "script": `await __newsnextTransport.call("hold", {}, "hold", 60000)`}, t.TempDir(), script.Host{Call: func(ctx context.Context, _ string, _ json.RawMessage) (any, error) {
				ready <- struct{}{}
				<-ctx.Done()
				return nil, ctx.Err()
			}}, nil)
			if holding.Err() == nil {
				t.Errorf("Holding script stopped unexpectedly: %v", err)
			}
		})
	}
	startup, stop := context.WithTimeout(context.Background(), 5*time.Second)
	defer stop()
	for range 4 {
		select {
		case <-ready:
		case <-startup.Done():
			t.Fatal("Script slots did not fill")
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	database, err := openDatabase(filepath.Join(t.TempDir(), "history.db"), false, true)
	if err != nil {
		t.Fatal(err)
	}
	defer database.Close()
	feed := Object{
		"id": "example:feed", "version": 2,
		"params":   Object{"owner": Object{"type": "text", "title": "Owner", "default": "default"}},
		"metadata": Object{"title": []any{"{{ feed.params.owner }}"}},
	}
	card := Card{FeedID: "example:feed", HistoryScopeID: "scope", Patch: Object{"params": Object{"owner": " Alice "}}, InitialMetadata: Object{"description": "Initial"}}
	result, err := resolveFeedResult(ctx, feed, card.FeedID, Object{"owner": "Alice"}, FeedResult{Items: []json.RawMessage{}, Metadata: Object{"title": []any{"Loaded"}}})
	if err != nil {
		t.Fatal(err)
	}
	snapshot := Load{Params: Object{"owner": "Alice"}, Result: result, FetchedAt: now(), LoadedAt: 1000}
	if _, _, err := database.retainContext(ctx, "scope", snapshot, &cardProjection{id: "card", value: raw(cardSnapshot{Load: snapshot})}); err != nil {
		t.Fatal(err)
	}
	source := &Source{ID: "example", Revision: "fixed", Feeds: map[string]Object{card.FeedID: feed}}
	service := &Server{
		engine: engine, database: database,
		workspace: &Workspace{state: workspaceFile{State: State{Data: ApplicationData{LiveCards: map[string]Card{"card": card}}}}},
		catalog:   &catalog{feeds: map[string]Object{card.FeedID: feed}, sources: map[string]*Source{"example": source}},
	}
	read, err := service.readCard(ctx, "card")
	if err != nil || read["content"] == nil {
		t.Fatalf("Snapshot read waited for a script slot: %v, %s", err, raw(read))
	}
	summaries, err := service.cardSummaries(ctx, []string{"card", "missing", "card"})
	if err != nil {
		t.Fatal(err)
	}
	if len(array(summaries)) != 2 || canonical(object(array(summaries)[0])["metadata"]) != canonical(Object{"title": []any{"Loaded"}, "description": "Initial"}) {
		t.Fatalf("Unexpected card summaries: %s", raw(summaries))
	}
	service.catalog.sources["example"] = &Source{ID: "example", Paths: []string{"unresolved"}, loading: make(chan struct{}, 1)}
	delete(service.catalog.feeds, card.FeedID)
	read, err = service.readCard(ctx, "card")
	if err != nil || read["definitionStatus"] != "pending" || read["content"] == nil {
		t.Fatalf("An unresolved Source must retain its snapshot without occupying a VM: %v, %s", err, raw(read))
	}
	if _, err := service.cardSummaries(ctx, []string{"card"}); err != nil {
		t.Fatalf("An unresolved Source blocked cached summaries: %v", err)
	}
	service.catalog.sources["example"], service.catalog.feeds[card.FeedID] = source, feed
	cacheKey := fingerprint("feed-result", []any{card.FeedID, feed["version"], source.Revision, snapshot.Params, uint64(0)})
	dependency := filepath.Join(resources, "source-executor.js")
	if err := database.PutCache(ctx, "app-feed", map[string]json.RawMessage{cacheKey: raw(sharedLoad{Load: snapshot, Dependencies: map[string]string{dependency: fileHash(dependency)}})}, 0); err != nil {
		t.Fatal(err)
	}
	load, err := service.loadFeed(ctx, card.FeedID, object(card.Patch["params"]), "", &BrowserLease{})
	if err != nil || !load.FetchProtected {
		t.Fatalf("Cached Feed load waited for a script slot: %v, %s", err, raw(load))
	}
	if _, err := database.history.ExecContext(ctx, "DELETE FROM card_snapshots WHERE card_id='card'"); err != nil {
		t.Fatal(err)
	}
	summaries, err = service.cardSummaries(ctx, []string{"card"})
	if err != nil || canonical(object(array(summaries)[0])["metadata"]) != canonical(Object{"title": []any{"Alice"}, "description": "Initial"}) {
		t.Fatalf("Uncached summary used the script engine: %v, %s", err, raw(summaries))
	}
}

func TestNativeFeedCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	feed := Object{"params": Object{"name": Object{"type": "text", "default": "default"}}}
	if _, err := normalizeFeedParams(ctx, feed, Object{}); !errors.Is(err, context.Canceled) {
		t.Fatalf("Parameter cancellation lost: %v", err)
	}
	if _, err := resolveFeedMetadata(ctx, feed, Object{}); !errors.Is(err, context.Canceled) {
		t.Fatalf("Metadata cancellation lost: %v", err)
	}
	if _, err := summarizeCard(ctx, "card", Card{}, feed, nil, 0); !errors.Is(err, context.Canceled) {
		t.Fatalf("Summary cancellation lost: %v", err)
	}
	if _, err := normalizeFeedOutput(ctx, Object{}); !errors.Is(err, context.Canceled) {
		t.Fatalf("Output cancellation lost: %v", err)
	}
	if _, err := finalizeFeedCollection(ctx, Object{}); !errors.Is(err, context.Canceled) {
		t.Fatalf("Terminal collection cancellation lost: %v", err)
	}
	if _, err := parseRSS(ctx, []byte("<feed/>")); !errors.Is(err, context.Canceled) {
		t.Fatalf("RSS cancellation lost: %v", err)
	}

}

func TestDeveloperFeedNativeParams(t *testing.T) {
	resources, err := filepath.Abs("../../dist")
	if err != nil {
		t.Fatal(err)
	}
	engine := script.New(resources)
	defer engine.Close()
	directory := t.TempDir()
	entry := filepath.Join(directory, "loaders.mjs")
	if err := os.WriteFile(entry, []byte(`export async function loadFeed(params) {return {items:[{title:typeof params.count+":"+params.count+":"+params.owner,url:"https://example.com/post",content:{html:'<p>Body <a href="/link">link</a></p>'}}],metadata:{description:"Loaded"}}}`), 0600); err != nil {
		t.Fatal(err)
	}
	definition := Object{"baseUrl": "https://example.com/", "title": "Example", "color": "blue", "feeds": []any{Object{"id": "feed",
		"network":  testNetwork("https://example.test", networkExtensionBackground),
		"params":   Object{"count": Object{"type": "number", "title": "Count", "default": 2, "min": 1}, "owner": Object{"type": "text", "title": "Owner", "default": "default"}},
		"metadata": Object{"title": "{{ feed.params.owner }} {{ feed.params.count }}"},
		"loader":   Object{"type": "custom", "load": "./loaders.mjs#loadFeed"},
	}}}
	ctx := context.Background()
	output, err := engine.Run(ctx, "catalog", Object{"sourceId": "example", "source": definition}, directory, script.Host{}, nil)
	if err != nil {
		t.Fatal(err)
	}
	var feeds []Object
	if err := json.Unmarshal(output.Value, &feeds); err != nil || len(feeds) != 1 {
		t.Fatalf("Invalid catalog: %s, %v", output.Value, err)
	}
	source := &Source{ID: "example", Definition: raw(definition), Directory: directory, Modules: map[string]string{"./loaders.mjs": entry}, Revision: "fixed", Dependencies: map[string]string{entry: fileHash(entry)}}
	if err := source.setCatalogFeeds(feeds); err != nil {
		t.Fatal(err)
	}
	service := &Server{
		Config: Config{Root: directory}, engine: engine,
		catalog: &catalog{sources: map[string]*Source{"example": source}}, workspace: &Workspace{},
		browsers: &browsers{}, httpClient: &http.Client{Transport: http.DefaultTransport},
	}
	for _, test := range []struct {
		params, expected Object
		title, metadata  string
	}{
		{Object{}, Object{"count": 2, "owner": "default"}, "number:2:default", "default 2"},
		{Object{"count": " 3 ", "owner": " Alice "}, Object{"count": 3, "owner": "Alice"}, "number:3:Alice", "Alice 3"},
	} {
		value, err := service.developerRun(ctx, Object{"feedId": "example:feed", "params": test.params})
		if err != nil {
			t.Fatal(err)
		}
		result := jsonValue(value)
		if canonical(object(result["execution"])["params"]) != canonical(test.expected) || canonical(object(array(result["data"])[0])["title"]) != canonical([]any{test.title}) || canonical(result["metadata"]) != canonical(Object{"title": []any{test.metadata}, "description": "Loaded"}) {
			t.Fatalf("Developer Feed parameters or metadata changed: %s", raw(result))
		}
		if canonical(object(array(result["data"])[0])["content"]) != canonical(Object{"markdown": "Body [link](/link)"}) {
			t.Fatalf("Collected HTML normalization changed: %s", raw(result))
		}
	}
	_, err = service.developerRun(ctx, Object{"feedId": "example:feed", "params": Object{"count": 0}})
	if err == nil || errorValue(err).Code != "INVALID_PARAMS" {
		t.Fatalf("Developer Feed accepted invalid parameters: %v", err)
	}
}

func TestNativeFeedBridgeValues(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := script.New(resources)
	defer engine.Close()
	for _, test := range []struct{ name, value, failure string }{
		{"undefined", `{items:[{title:"Post",url:"/post",publishedAt:undefined}],metadata:undefined}`, ""},
		{"null-metadata", `{items:[{title:"Post",url:"/post"}],metadata:null}`, "metadata must be an object"},
		{"nan-stats", `{items:[{title:"Post",url:"/post",stats:{likes:NaN}}]}`, "stats.likes must be a finite number"},
		{"infinite-timestamp", `{items:[{title:"Post",url:"/post",publishedAt:Infinity}]}`, "publishedAt must be a finite number"},
		{"nan-info", `{items:[{title:"Post",url:"/post",info:{count:NaN}}]}`, "info.count must be a finite scalar"},
		{"undefined-extra", `{items:[{title:"Post",url:"/post"}],extra:undefined}`, "extra is not supported"},
	} {
		t.Run(test.name, func(t *testing.T) {
			directory := t.TempDir()
			entry := filepath.Join(directory, "source.mjs")
			code := `export async function loadFeed(){return (` + test.value + `)}`
			if err := os.WriteFile(entry, []byte(code), 0600); err != nil {
				t.Fatal(err)
			}
			output, err := engine.Run(context.Background(), "load", Object{"sourceId": "example", "source": Object{"baseUrl": "https://example.com/", "title": "Example", "color": "blue", "feeds": []any{Object{"id": "feed", "network": testNetwork("https://example.test", networkExtensionBackground), "loader": Object{"type": "custom", "load": "./source.mjs#loadFeed"}}}}, "modules": Object{"./source.mjs": entry}, "feedKey": "feed"}, directory, script.Host{}, nil)
			var load Load
			if err == nil {
				load, err = finalizeFeedCollection(context.Background(), output.Collected)
			}
			if test.failure != "" {
				if err == nil || !strings.Contains(err.Error(), test.failure) {
					t.Fatalf("Invalid script value crossed the Go bridge: %v", err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if len(load.Result.Items) != 1 || canonical(load.Result.Items[0]) != canonical(Object{"title": []any{"Post"}, "url": "/post"}) {
				t.Fatalf("Optional script values changed: %s", raw(load))
			}

		})
	}
}

func TestNativeRSSProcessing(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := script.New(resources)
	defer engine.Close()
	for _, test := range []struct{ name, body, url, markdown, failure string }{
		{"atom", `<feed><title>Feed</title><link href="/home"/><entry><title>Post</title><link href="/post"/><content><![CDATA[<p><a href="/link">Link</a></p>]]></content></entry></feed>`, "https://configured.example/post", "[Link](https://configured.example/link)", ""},
		{"json", `{"version":"https://jsonfeed.org/version/1.1","title":"Feed","home_page_url":"/home","items":[{"title":"Post","url":"https://example.test/post","content_html":"<p><a href='/link'>Link</a></p>"}]}`, "https://example.test/post", "[Link](https://configured.example/link)", ""},
		{"malformed", `<rss><channel><item></channel></rss>`, "", "", "Cannot fetch RSS data"},
		{"literal-url", `<feed><entry><title>Post</title><link href="https://"/></entry></feed>`, "https://", "", ""},
	} {
		t.Run(test.name, func(t *testing.T) {
			fetches := 0
			output, err := engine.Run(context.Background(), "load", Object{"sourceId": "rss", "feedKey": "feed", "source": Object{"baseUrl": "https://configured.example/root/",
				"title": "RSS", "color": "blue", "feeds": []any{Object{"id": "feed", "network": testNetwork("https://example.test", networkExtensionBackground), "loader": Object{"type": "rss", "url": "https://example.test/feed"}}},
			}}, t.TempDir(), script.Host{RSS: parseRSS, Fetch: func(request *http.Request) (*http.Response, error) {
				fetches++
				return testHTTPResponse("https://redirect.example/news/feed", 200, []byte(test.body)), nil
			}}, nil)
			if fetches != 1 {
				t.Fatalf("RSS bridge count differs: fetch=%d", fetches)
			}
			var load Load
			if err == nil {
				load, err = finalizeFeedCollection(context.Background(), output.Collected)
			}
			if test.failure != "" {
				if err == nil || !strings.Contains(err.Error(), test.failure) {
					t.Fatalf("Invalid RSS was not rejected: %v", err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			item := object(load.Result.Items[0])
			if item["url"] != test.url || text(object(item["content"])["markdown"]) != test.markdown || (strings.Contains(test.body, "/home") && load.Result.Metadata["url"] != "https://configured.example/home") {
				t.Fatalf("RSS response URL or body normalization changed: %s", raw(load))
			}

		})
	}
}

func TestRSSFetchRetries(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := script.New(resources)
	defer engine.Close()
	input := Object{"sourceId": "rss", "feedKey": "feed", "source": Object{"baseUrl": "https://example.test/", "title": "RSS", "color": "blue", "feeds": []any{Object{"id": "feed", "network": testNetwork("https://example.test", networkExtensionBackground), "loader": Object{"type": "rss", "url": "https://example.test/feed"}}}}}
	for _, status := range []int{503, 204, 205} {
		t.Run(fmt.Sprint(status), func(t *testing.T) {
			attempts := 0
			host := script.Host{RSS: parseRSS, Fetch: func(request *http.Request) (*http.Response, error) {
				attempts++
				response := testHTTPResponse("https://example.test/feed", 200, []byte(`<feed><entry><title>Post</title><link href='/post'/></entry></feed>`))
				response.Header.Set("Retry-After", "0")
				if attempts == 1 {
					response.StatusCode = status
					response.Status = http.StatusText(status)
					response.Body = io.NopCloser(strings.NewReader("Unparsed HTTP error"))
				}
				return response, nil
			}}
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			output, err := engine.Run(ctx, "load", input, t.TempDir(), host, nil)
			if status == 204 || status == 205 {
				if err == nil || !strings.Contains(err.Error(), "Cannot fetch RSS data") || attempts != 1 {
					t.Fatalf("Empty response: attempts=%d, err=%v", attempts, err)
				}
				return
			}
			if err != nil || attempts != 2 {
				t.Fatalf("RSS retry: attempts=%d, err=%v", attempts, err)
			}
			load, err := finalizeFeedCollection(ctx, output.Collected)
			if err != nil || len(load.Result.Items) != 1 {
				t.Fatalf("Retried RSS: %v", err)
			}
		})
	}
}

func TestRSSFetchCancellation(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := script.New(resources)
	defer engine.Close()
	started, stopped := make(chan struct{}), make(chan struct{})
	host := script.Host{RSS: parseRSS, Fetch: func(request *http.Request) (*http.Response, error) {
		defer close(stopped)
		close(started)
		<-request.Context().Done()
		return nil, request.Context().Err()
	}}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	finished := make(chan error, 1)
	directory := t.TempDir()
	go func() {
		_, err := engine.Run(ctx, "load", Object{"sourceId": "rss", "feedKey": "feed", "source": Object{"title": "RSS", "color": "blue", "feeds": []any{Object{"id": "feed", "network": testNetwork("https://example.test", networkExtensionBackground), "loader": Object{"type": "rss", "url": "https://example.test/feed"}}}}}, directory, host, nil)
		finished <- err
	}()
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		t.Fatal("RSS fetch did not start")
	}
	cancel()
	select {
	case err := <-finished:
		if err == nil {
			t.Fatal("Canceled RSS returned a result")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("RSS VM survived cancellation")
	}
	select {
	case <-stopped:
	case <-time.After(time.Second):
		t.Fatal("RSS transport survived cancellation")
	}
}

func TestNativeRSSLimits(t *testing.T) {
	if _, err := parseRSS(context.Background(), make([]byte, (16<<20)+1)); err == nil {
		t.Fatal("Oversized RSS input was accepted")
	}
	for _, document := range []string{
		"<feed>" + strings.Repeat("<item/>", 100000) + "</feed>",
		strings.Repeat("<feed>", 257) + strings.Repeat("</feed>", 257),
	} {
		if _, err := parseXML(context.Background(), document); err == nil {
			t.Fatal("XML exceeded its parsing budget")
		}
	}
}

func TestRSSLocalTimestamp(t *testing.T) {
	want := time.Date(2026, time.July, 24, 0, 12, 0, 0, time.Local).UnixMilli()
	got := rssTimestamp("2026-07-24T00:12")
	if got == nil || *got != want {
		t.Fatalf("Timezone-less feed dates must use the server's local zone: %v, want %d", got, want)
	}
}

func TestSourceNativeTransport(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := script.New(resources)
	defer engine.Close()
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-NewsNext-Credentials") != "" || r.Header.Get("X-NewsNext-Redirect") != "" {
			t.Error("Internal transport headers reached upstream")
		}
		switch r.URL.Path {
		case "/rss":
			fmt.Fprint(w, `<rss><channel><item><title>Post</title><link>https://example.com/post</link></item></channel></rss>`)
		case "/html":
			fmt.Fprint(w, `<article><a href="https://example.com/post">Post</a></article>`)
		default:
			w.Header().Set("Content-Type", "application/json")
			fmt.Fprint(w, `[{"title":"Post","url":"https://example.com/post"}]`)
		}
	}))
	defer upstream.Close()
	service := &Server{Config: Config{Root: t.TempDir()}, engine: engine, catalog: &catalog{sources: map[string]*Source{}}, browsers: &browsers{}, httpClient: upstream.Client()}
	for _, kind := range []string{"json", "html", "rss"} {
		t.Run(kind, func(t *testing.T) {
			loader := Object{"type": kind, "url": upstream.URL + "/" + kind}
			if kind == "json" {
				loader["fields"] = Object{"title": "title", "url": "url"}
			}
			if kind == "html" {
				loader["items"] = "article"
				loader["fields"] = Object{"title": "a", "url": Object{"select": "a", "attr": "href"}}
			}
			feed := Object{"id": "feed", "network": testNetwork(upstream.URL, networkDirect), "loader": loader}
			source := Object{"title": "Example", "color": "blue", "feeds": []any{feed}}
			value, err := service.developerRun(context.Background(), Object{"sourceId": "example", "source": source, "feedId": "feed", "debug": true})
			if err != nil {
				t.Fatal(err)
			}
			result := jsonValue(value)
			fetches := array(result["fetches"])
			if len(array(result["data"])) != 1 || len(fetches) != 1 || object(fetches[0])["transport"] != networkDirect || object(fetches[0])["browserId"] != nil || object(fetches[0])["complete"] != true {
				t.Fatalf("Native Source did not complete without a browser: %s", raw(result))
			}
			feed["network"] = testNetwork(upstream.URL, networkExtensionBackground)
			if _, err := service.developerRun(context.Background(), Object{"sourceId": "example", "source": source, "feedId": "feed"}); err == nil {
				t.Fatal("Browser transport unexpectedly succeeded without a browser")
			}
		})
	}
}

func TestFeedCacheChecksConditionalImports(t *testing.T) {
	path := filepath.Join(t.TempDir(), "conditional.mjs")
	if err := os.WriteFile(path, []byte("export default 1"), 0600); err != nil {
		t.Fatal(err)
	}
	cached := map[string]string{"verified": "hash", path: fileHash(path)}
	verified := map[string]string{"verified": "hash"}
	if !cacheDependenciesMatch(cached, verified) {
		t.Fatal("Lost the current resolution's verified hashes")
	}
	if err := os.WriteFile(path, []byte("export default 2"), 0600); err != nil {
		t.Fatal(err)
	}
	if cacheDependenciesMatch(cached, verified) {
		t.Fatal("Missed a changed import outside the current graph")
	}
	if cacheDependenciesMatch(map[string]string{"verified": "old"}, verified) {
		t.Fatal("Accepted a stale verified hash")
	}
}
