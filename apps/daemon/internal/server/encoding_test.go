package server

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"

	"newsnext/server/internal/requestpolicy"
	"newsnext/server/internal/script"
)

func TestHTMLDecoder(t *testing.T) {
	for _, tc := range []struct {
		label string
		data  []byte
		want  string
	}{
		{"", []byte("\ufeffA"), "A"},
		{"utf-8", []byte("\ufeff\ufeffA"), "\ufeffA"},
		{"utf-8", []byte{65, 0xff, 66}, "A�B"},
		{"utf-16le", []byte{0xff, 0xfe, 65, 0}, "A"},
		{"utf-16be", []byte{0xfe, 0xff, 0, 65}, "A"},
		{"iso-8859-1", []byte{0x80}, "€"},
		{"utf-8", []byte{0, 65, 66, 0}[1:3], "AB"},
	} {
		decode := compileHTMLDecoder(tc.label)
		if got, err := decode(tc.data); err != nil || got != tc.want {
			t.Errorf("%q %x produced %q, %v, want %q", tc.label, tc.data, got, err, tc.want)
		}
	}
}

func TestHTMLLegacyEncoding(t *testing.T) {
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
			output, err := testSourceLoad(ctx, nil, input, t.TempDir(), script.Host{Fetch: requestpolicy.Standard(func(request *http.Request) (*http.Response, error) {
				return testHTTPResponse("https://example.test/articles", 200, body), nil
			})})
			if encoding == "unsupported-encoding" {
				if err == nil || !strings.Contains(err.Error(), encoding) {
					t.Fatalf("Expected unsupported encoding error, got %v", err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			load, err := finalizeFeedCollection(ctx, nil, Object{}, output.Data)
			if err != nil {
				t.Fatal(err)
			}
			if len(load.Result.Items) != 1 || feedText(object(load.Result.Items[0])["title"]) != "中文" || object(load.Result.Items[0])["url"] != "https://example.test/item" {
				t.Fatalf("Incorrect decoded Feed: %s", raw(load))
			}

		})
	}
}
