package server

import (
	"context"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"newsnext/server/internal/script"
)

func TestHTMLLegacyEncoding(t *testing.T) {
	resources, err := filepath.Abs("../../dist")
	if err != nil {
		t.Fatal(err)
	}
	engine := script.New(resources)
	defer engine.Close()
	body := []byte("<article><h2>\xd6\xd0\xce\xc4</h2><a href='/item'>Link</a></article>")
	for _, encoding := range []string{"gb2312", "GBK", "gb18030", "unsupported-encoding"} {
		t.Run(encoding, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			input := Object{
				"sourceId": "legacy", "feedKey": "feed",
				"source": Object{"baseUrl": "https://example.test/",
					"title": "Legacy", "color": "slate",
					"snippets": Object{"common": Object{}},
					"feeds": []any{Object{"use": []string{"common"}, "id": "feed", "network": []any{}, "loader": Object{
						"type": "html", "url": "https://example.test/articles", "decoding": encoding,
						"items": "article", "fields": Object{"title": "h2", "url": Object{"select": "a", "attr": "href"}},
					}}},
				},
			}
			output, err := engine.Run(ctx, "load", input, t.TempDir(), script.Host{Fetch: func(request *http.Request) (*http.Response, error) {
				return testHTTPResponse("https://example.test/articles", 200, body), nil
			}}, nil)
			if encoding == "unsupported-encoding" {
				if err == nil || !strings.Contains(err.Error(), encoding) {
					t.Fatalf("Expected unsupported encoding error, got %v", err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			load, err := finalizeFeedCollection(ctx, output.Collected)
			if err != nil {
				t.Fatal(err)
			}
			if len(load.Result.Items) != 1 || feedText(object(load.Result.Items[0])["title"]) != "中文" || object(load.Result.Items[0])["url"] != "https://example.test/item" {
				t.Fatalf("Incorrect decoded Feed: %s", raw(load))
			}

		})
	}
}
