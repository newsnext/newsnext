package server

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"newsnext/server/internal/requestpolicy"
	"newsnext/server/internal/script"
)

func TestCustomLoaderProcessing(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := script.New(resources)
	defer engine.Close()
	directory := t.TempDir()
	entry := filepath.Join(directory, "loaders.ts")
	code := `import {parseHtml,parseRss,htmlToMarkdown} from '@newsnext/sdk/source';
 import type {FeedLoaderContext} from '@newsnext/sdk/source';
 export async function loadFeed(params: {category: string}, ctx: FeedLoaderContext) {
   const json = await ctx.fetch(ctx.resolveUrl('/json')).json<{title:string,url:string}[]>();
   const $ = parseHtml(await ctx.fetch(ctx.resolveUrl('/html')).text());
   const rss = parseRss(new Uint8Array(await ctx.fetch(ctx.resolveUrl('/rss')).arrayBuffer()));
   return {items:[
     ...json.map(item=>({title:params.category+': '+item.title,url:ctx.resolveUrl(item.url)})),
     ...$('article').map((_,node)=>({title:params.category+': '+$(node).find('a').text(),url:ctx.resolveUrl($(node).find('a').attr('href')!),content:{markdown:htmlToMarkdown($(node).html()!, 'https://example.test/')}})).get(),
     ...rss.items,
   ],metadata:{title:params.category}};
 }`
	if err := os.WriteFile(entry, []byte(code), 0600); err != nil {
		t.Fatal(err)
	}
	input := Object{"sourceId": "example", "feedKey": "feed", "source": Object{"baseUrl": "https://example.test/", "title": "Example", "color": "blue", "feeds": []any{Object{
		"id": "feed", "network": testNetwork("https://example.test", networkDirect),
		"params": Object{"category": Object{"type": "select", "title": "Category", "default": "news", "values": []any{Object{"value": "news", "label": "News"}}}},
		"loader": Object{"type": "custom", "load": "./loaders.ts#loadFeed"},
	}}}, "params": Object{"category": "news"}}
	requests := []string{}
	host := script.Host{RSS: parseRSS, Fetch: requestpolicy.Standard(func(request *http.Request) (*http.Response, error) {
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
	})}
	output, err := testSourceLoad(context.Background(), engine, input, directory, host)
	if err != nil {
		t.Fatal(err)
	}
	load, err := finalizeFeedCollection(context.Background(), nil, object(input["params"]), output.Data)
	if err != nil {
		t.Fatal(err)
	}
	if len(load.Result.Items) != 3 || strings.Join(requests, ",") != "/json,/html,/rss" {
		t.Fatalf("Lost custom result or repeated execution: %s, requests=%v", raw(load.Result), requests)
	}
	for index, want := range []string{"news: JSON", "news: HTML", "RSS"} {
		item := object(load.Result.Items[index])
		if feedText(item["title"]) != want || text(item["url"]) != []string{"https://example.test/json-post", "https://example.test/html-post", "https://example.test/rss-post"}[index] {
			t.Fatalf("Invalid custom item: %s", raw(item))
		}
	}
}
