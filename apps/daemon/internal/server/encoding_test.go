package server

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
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
				"source": Object{
					"title": "Legacy", "color": "slate",
					"defaults": Object{"baseUrl": "https://example.test/"},
					"feeds": Object{"feed": Object{"loader": Object{
						"type": "html", "url": "https://example.test/articles", "decoding": encoding,
						"items": "article", "fields": Object{"title": "h2", "url": Object{"select": "a", "attr": "href"}},
					}}},
				},
			}
			output, err := engine.Run(ctx, "load", input, t.TempDir(), script.Host{Call: func(_ context.Context, method string, _ json.RawMessage) (any, error) {
				if method != "source.fetch" {
					return nil, fmt.Errorf("Unexpected host call %s", method)
				}
				return Object{"url": "https://example.test/articles", "status": 200, "statusText": "OK", "headers": [][]string{{"content-type", "text/html"}}, "body": base64.StdEncoding.EncodeToString(body)}, nil
			}}, nil, nil)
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
