package server

import (
	"strings"
	"testing"

	"newsnext/server/internal/requestpolicy"
)

func TestLoaderRetryContracts(t *testing.T) {
	for _, retry := range []any{0, requestpolicy.MaxRetries, -1, requestpolicy.MaxRetries + 1, 1.5, false, "1", nil} {
		loader := Object{"type": "rss", "url": "https://example.test/rss", "fetchOptions": Object{"retry": retry}}
		feed := Object{"loader": loader, "network": []any{}}
		widget := Object{"title": "Latest", "loader": loader}
		valid := retry == 0 || retry == requestpolicy.MaxRetries
		if err := validateExpandedFeed("sample:news", 0, feed, nil, feed); (err == nil) != valid || err != nil && !strings.Contains(err.Error(), "loader.fetchOptions.retry") {
			t.Fatalf("Unexpected Feed validation for retry=%#v: %v", retry, err)
		}
		if err := validate("widget", widget); (err == nil) != valid {
			t.Fatalf("Unexpected Widget validation for retry=%#v: %v", retry, err)
		}
	}
}

func TestExpandedFeedDiagnostics(t *testing.T) {
	html := Object{"type": "html", "url": "https://example.test", "fields": Object{"title": "h2", "url": Object{"select": "a", "attr": "href"}}}
	base := Object{"_": Object{"loader": html, "network": []any{}}}
	for _, tc := range []struct {
		name           string
		feed, snippets Object
		want           string
	}{
		{"valid", Object{}, base, ""},
		{"typo in snippet", Object{}, Object{"_": Object{"network": []any{}, "loader": Object{"type": "html", "url": "https://example.test", "fields": Object{"title": "h2", "urrl": Object{"select": "a", "attr": "href"}}}}}, "snippets._.loader.fields.urrl: unknown property 'urrl'"},
		{"omitted field", Object{"omit": []any{"loader.fields.url"}}, base, "feeds[2].omit: must have required properties url"},
		{"missing loader", Object{"network": []any{}}, nil, "feeds[2].loader: must have required properties loader"},
		{"overridden fields", Object{"loader": Object{"fields": Object{"title": Object{"attr": false}}}}, base, "feeds[2].loader.fields.title.attr:"},
		{"parameter type", Object{"params": Object{"limit": Object{"type": "number", "title": "Limit", "default": "bad"}}}, base, "feeds[2].params.limit.default: got string, want number"},
		{"transform argument", Object{"loader": Object{"fields": Object{"title": Object{"transform": Object{"op": "truncate", "length": -1}}}}}, base, "feeds[2].loader.fields.title.transform.length:"},
		{"conflicting inputs", Object{"loader": Object{"request": "./index.js#load"}}, base, "feeds[2].loader: must have exactly one of url, exec or request"},
		{"callback query", Object{"omit": []any{"loader.url"}, "loader": Object{"request": "./index.js#load", "query": Object{"count": 10}}}, base, "feeds[2].loader: query and fetchOptions require a url input"},
		{"conflicting bodies", Object{"loader": Object{"fetchOptions": Object{"body": "str", "json": Object{}}}}, base, "feeds[2].loader.fetchOptions: cannot combine body and json"},
		{"empty embedded attribute", Object{"network": []any{}, "loader": Object{"type": "json", "url": "https://example.test", "fields": Object{"title": "title", "url": "url"}, "embeddedJson": Object{"select": "script", "attr": ""}}}, nil, "feeds[2].loader.embeddedJson.attr:"},
		{"unknown loader type", Object{"loader": Object{"type": "xml"}}, base, "feeds[2].loader.type:"},
		{"escaped key", Object{"use": []any{"example"}}, Object{"_": base["_"], "example": Object{"loader": Object{"fields": Object{"u.rl/~": "bad"}}}}, `snippets.example.loader.fields["u.rl/~"]: unknown property 'u.rl/~'`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			config := expandFeedConfig(tc.feed, tc.snippets, nil)
			err := validateExpandedFeed("sample:news", 2, tc.feed, tc.snippets, config)
			if tc.want == "" {
				if err != nil {
					t.Fatal(err)
				}
				return
			}
			prefix := "Invalid Feed 'sample:news' at " + tc.want
			if err == nil || !strings.HasPrefix(err.Error(), prefix) || strings.Contains(err.Error(), "\n") {
				t.Fatalf("Got %v, want %s", err, prefix)
			}
		})
	}
}
