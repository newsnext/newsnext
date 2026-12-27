package server

import (
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"newsnext/server/internal/requestpolicy"
	"newsnext/server/internal/script"
)

// BenchmarkSourceLoad excludes DNS, network latency, catalog resolution and SQLite.
func BenchmarkSourceLoad(b *testing.B) {
	resources, _ := filepath.Abs("../../dist")
	engine := script.New(resources)
	defer engine.Close()
	dir := b.TempDir()
	module := filepath.Join(dir, "bench.js")
	if err := os.WriteFile(module, []byte(`export async function request(_,ctx){return ctx.fetch("https://example.test/data")}
 export async function load(_,ctx){return {items:await (await request(_,ctx)).json()}}`), 0600); err != nil {
		b.Fatal(err)
	}
	var data, html, rss []string
	for i := range 50 {
		data = append(data, fmt.Sprintf(`{"title":"Article %d","url":"https://example.test/%d"}`, i, i))
		html = append(html, fmt.Sprintf(`<article><a href="https://example.test/%d">Article %d</a></article>`, i, i))
		rss = append(rss, fmt.Sprintf(`<item><title>Article %d</title><link>https://example.test/%d</link></item>`, i, i))
	}
	for _, kind := range []string{"json", "html", "rss", "request", "custom"} {
		b.Run(kind, func(b *testing.B) {
			body := "[" + strings.Join(data, ",") + "]"
			loader := Object{"type": kind, "url": "https://example.test/data"}
			switch kind {
			case "html":
				loader["items"] = "article"
				loader["fields"] = Object{"title": "a", "url": Object{"select": "a", "attr": "href"}}
				body = strings.Join(html, "")
			case "rss":
				body = "<rss><channel>" + strings.Join(rss, "") + "</channel></rss>"
			case "custom":
				loader = Object{"type": "custom", "load": "./bench.js#load"}
			case "request", "json":
				if kind == "request" {
					loader = Object{"type": "json", "request": "./bench.js#request"}
				}
				loader["fields"] = Object{"title": "title", "url": "url"}
			}
			definition := Object{"title": "Example", "color": "blue", "feeds": []any{Object{"id": "feed", "network": testNetwork("https://example.test", networkDirect), "loader": loader}}}
			source := &Source{ID: "example", Directory: dir}
			if err := source.compile(b.Context(), raw(definition)); err != nil {
				b.Fatal(err)
			}
			plan := source.Feeds["example:feed"]
			host := script.Host{RSS: parseRSS, Fetch: requestpolicy.Standard(func(req *http.Request) (*http.Response, error) {
				return &http.Response{Request: req, StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(body))}, nil
			})}
			b.ReportAllocs()
			for b.Loop() {
				out, err := plan.run(b.Context(), engine, source, Object{}, nil, host, nil, nil)
				if err != nil {
					b.Fatal(err)
				}
				result, err := finalizeFeedCollection(b.Context(), nil, Object{}, out.Data)
				if err != nil || len(result.Result.Items) != 50 {
					b.Fatalf("load: %d %v", len(result.Result.Items), err)
				}
			}
		})
	}
}
