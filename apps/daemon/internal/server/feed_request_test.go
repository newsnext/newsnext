package server

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"github.com/MoeForge/moego/json"
	"newsnext/server/internal/script"
)

func TestNativeDeclarativeRequests(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := script.New(resources)
	defer engine.Close()
	const expectedURL = "https://example.com/api?keep=+%7E&old=a%2Fb+%E4%B8%AD&2=two&zebra=last"
	const body = `{"rows":[{"title":"POST","url":"/post","views":"0","body":"<p>Body</p>"}]}`
	for _, customRequest := range []bool{false, true} {
		t.Run(fmt.Sprintf("customRequest=%t", customRequest), func(t *testing.T) {
			directory := t.TempDir()
			definition := Object{"baseUrl": "https://example.com/news/", "title": "Example", "color": "blue", "snippets": Object{"common": Object{

				"params": Object{"id": Object{"type": "text", "title": "ID", "default": "default"}},
				"loader": Object{"type": "json", "url": "/api?keep=%20~&old=1&old=2", "items": "rows", "fields": Object{
					"title": "title", "url": "url", "stats": Object{"views": "views"}, "content": Object{"html": "body"},
				}, "fetchOptions": Object{"method": "POST", "headers": Object{"x-id": "{{ feed.params.id | url_query }}"}, "json": Object{"enabled": "{{ false }}", "count": "{{ 0 }}"}}},
			}}, "feeds": []any{Object{"use": []string{"common"}, "id": "feed", "network": []any{}, "loader": Object{
				"query":  Object{"old": "{{ feed.params.id }}", "2": "two", "zebra": "last"},
				"fields": Object{"title": Object{"select": "title", "transform": "lowercase"}},
			}}}}
			input := Object{"sourceId": "example", "feedKey": "feed", "params": Object{"id": "a/b 中"}}
			if customRequest {
				entry := filepath.Join(directory, "source.mjs")
				code := "export function requestFeed({url}) {if(url !== " + string(raw(expectedURL)) + ") throw Error('request URL changed'); return new Response(" + string(raw(body)) + ",{headers:{'content-type':'application/json'}})}"
				if err := os.WriteFile(entry, []byte(code), 0600); err != nil {
					t.Fatal(err)
				}
				loader := object(object(object(definition["snippets"])["common"])["loader"])
				object(array(definition["feeds"])[0])["omit"] = []string{"loader.fetchOptions"}
				loader["request"] = "./source.mjs#requestFeed"
				input["modules"] = Object{"./source.mjs": entry}
			}
			input["source"] = definition
			fetches := 0
			bridge := script.Host{Fetch: func(request *http.Request) (*http.Response, error) {
				fetches++
				if request.URL.String() != expectedURL || request.Method != "POST" {
					return nil, fmt.Errorf("Unexpected request: %s %s", request.Method, request.URL)
				}
				data, err := io.ReadAll(request.Body)
				if err != nil || canonical(json.RawMessage(data)) != canonical(Object{"enabled": false, "count": 0}) {
					return nil, fmt.Errorf("JSON body types changed: %s", data)
				}
				return testHTTPResponse(expectedURL, 200, []byte(body)), nil
			}}
			if _, err := engine.Run(context.Background(), "catalog", input, directory, bridge, nil); err != nil {
				t.Fatal(err)
			}
			output, err := engine.Run(context.Background(), "load", input, directory, bridge, nil)
			if err != nil {
				t.Fatal(err)
			}
			load, err := finalizeFeedCollection(context.Background(), output.Collected)
			if err != nil || len(load.Result.Items) != 1 {
				t.Fatalf("Invalid native result: %v", err)
			}

			item := jsonValue(load.Result.Items[0])
			if canonical(item) != canonical(Object{"title": []any{"post"}, "url": "https://example.com/post", "stats": Object{"views": 0}, "content": Object{"markdown": "Body"}}) {
				t.Fatalf("JSON extraction or normalization changed: %s", raw(item))
			}
			if (!customRequest && fetches != 1) || (customRequest && fetches != 0) {
				t.Fatalf("Native request/output path repeated or skipped work: fetches=%d", fetches)
			}
		})
	}
}
