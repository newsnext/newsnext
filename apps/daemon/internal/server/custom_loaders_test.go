package server

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"newsnext/server/internal/script"
)

func TestCustomLoaderComposition(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := script.New(resources)
	defer engine.Close()
	directory := t.TempDir()
	entry := filepath.Join(directory, "loaders.ts")
	code := `import {loadJson,loadHtml,loadRss} from '@newsnext/sdk/source';
 import type {FeedLoaderContext} from '@newsnext/sdk/source';
 export async function loadFeed(params: {category: string}, ctx: FeedLoaderContext) {
   const json = await loadJson({url:'https://example.test/json', fields:{title:{select:'title',template:'{{ feed.paramLabels.category }}: {{ field.value }}'},url:'url'}}, ctx);
   const html = await loadHtml({url:'https://example.test/html',items:'article',fields:{title:{select:'a',template:'{{ feed.paramLabels.category }}: {{ field.value }}'},url:{select:'a',attr:'href'}}}, ctx);
   const rss = await loadRss('https://example.test/rss', ctx);
   return {items:[...json.items,...html.items,...rss.items],metadata:{title:params.category}};
 }`
	if err := os.WriteFile(entry, []byte(code), 0600); err != nil {
		t.Fatal(err)
	}
	input := Object{"sourceId": "example", "feedKey": "feed", "source": Object{"baseUrl": "https://example.test/", "title": "Example", "color": "blue", "feeds": []any{Object{
		"id": "feed", "capabilities": Object{"network": []any{"example.test"}},
		"params": Object{"category": Object{"type": "select", "title": "Category", "default": "news", "values": []any{Object{"value": "news", "label": "News"}}}},
		"loader": Object{"type": "custom", "load": "./loaders.ts#loadFeed"},
	}}}, "modules": Object{"./loaders.ts": entry}, "params": Object{"category": "news"}}
	requests := []string{}
	host := script.Host{RSS: parseRSS, Fetch: func(request *http.Request) (*http.Response, error) {
		requests = append(requests, request.URL.Path)
		var body string
		switch request.URL.Path {
		case "/json":
			body = `[{"title":"JSON","url":"/json-post"}]`
		case "/html":
			body = `<article><a href="/html-post">HTML</a></article>`
		case "/rss":
			body = `<rss><channel><item><title>RSS</title><link>https://example.test/rss-post</link></item></channel></rss>`
		default:
			t.Fatalf("Unexpected request: %s", request.URL)
		}
		return testHTTPResponse(request.URL.String(), 200, []byte(body)), nil
	}}
	output, err := engine.Run(context.Background(), "load", input, directory, host, nil)
	if err != nil {
		t.Fatal(err)
	}
	load, err := finalizeFeedCollection(context.Background(), output.Collected)
	if err != nil {
		t.Fatal(err)
	}
	if len(load.Result.Items) != 3 || strings.Join(requests, ",") != "/json,/html,/rss" {
		t.Fatalf("Lost composed result or repeated execution: %s, requests=%v", raw(load.Result), requests)
	}
	for index, want := range []string{"News: JSON", "News: HTML", "RSS"} {
		item := object(load.Result.Items[index])
		if feedText(item["title"]) != want || text(item["url"]) != []string{"https://example.test/json-post", "https://example.test/html-post", "https://example.test/rss-post"}[index] {
			t.Fatalf("Invalid composed item: %s", raw(item))
		}
	}
	// A helper must reject undeclared destinations before entering the host.
	input["source"].(Object)["feeds"].([]any)[0].(Object)["capabilities"] = Object{"network": []any{}}
	requests = nil
	if _, err := engine.Run(context.Background(), "load", input, directory, host, nil); err == nil || !strings.Contains(err.Error(), "undeclared host") || len(requests) != 0 {
		t.Fatalf("Lost helper network boundary: %v, requests=%v", err, requests)
	}
}
