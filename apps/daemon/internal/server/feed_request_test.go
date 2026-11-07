package server

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"newsnext/server/internal/script"
)

func TestNativeDeclarativeRequests(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := script.New(resources)
	defer engine.Close()
	const expectedURL = "https://example.com/api?keep=+%7E&old=a%2Fb+%E4%B8%AD&2=two&zebra=last"
	const body = `{"rows":[{"title":"POST","url":"/post","views":"0","body":"<p>Body</p>"}]}`
	for _, module := range []bool{false, true} {
		t.Run(fmt.Sprintf("module=%t", module), func(t *testing.T) {
			directory := t.TempDir()
			definition := Object{"title": "Example", "color": "blue", "defaults": Object{
				"baseUrl": "https://example.com/news/",
				"params":  Object{"id": Object{"type": "text", "title": "ID", "default": "default"}},
				"loader": Object{"type": "json", "url": "/api?keep=%20~&old=1&old=2", "items": "rows", "fields": Object{
					"title": "title", "url": "url", "stats": Object{"views": "views"}, "content": Object{"html": "body"},
				}, "fetchOptions": Object{"method": "POST", "headers": Object{"x-id": "{{ scope.params.id | url_query }}"}, "json": Object{"enabled": "{{ false }}", "count": "{{ 0 }}"}}},
			}, "feeds": Object{"feed": Object{"loader": Object{
				"query":  Object{"old": "{{ scope.params.id }}", "2": "two", "zebra": "last"},
				"fields": Object{"title": Object{"select": "title", "transform": "lowercase"}},
			}}}}
			input := Object{"sourceId": "example", "feedKey": "feed", "params": Object{"id": "a/b 中"}}
			if module {
				entry := filepath.Join(directory, "source.mjs")
				code := "const source=" + string(raw(definition)) + "; delete source.defaults.loader.fetchOptions; source.defaults.loader.request = ({url}) => {if(url !== " + string(raw(expectedURL)) + ") throw Error('request URL changed'); return new Response(" + string(raw(body)) + ",{headers:{'content-type':'application/json'}})}; export default source"
				if err := os.WriteFile(entry, []byte(code), 0600); err != nil {
					t.Fatal(err)
				}
				input["entry"] = entry
			} else {
				input["source"] = definition
			}
			fetches := 0
			bridge := script.Host{Call: func(_ context.Context, method string, value json.RawMessage) (any, error) {
				fetches++
				var request Object
				if err := json.Unmarshal(value, &request); err != nil {
					return nil, err
				}
				if method != "source.fetch" || request["url"] != expectedURL || request["method"] != "POST" {
					return nil, fmt.Errorf("Unexpected request: %s %s", method, value)
				}
				data, err := base64.StdEncoding.DecodeString(text(request["body"]))
				if err != nil || canonical(json.RawMessage(data)) != canonical(Object{"enabled": false, "count": 0}) {
					return nil, fmt.Errorf("JSON body types changed: %s", data)
				}
				return Object{"url": expectedURL, "status": 200, "statusText": "OK", "headers": [][]string{{"content-type", "application/json"}}, "body": base64.StdEncoding.EncodeToString([]byte(body))}, nil
			}}
			if _, err := engine.Run(context.Background(), "catalog", input, directory, bridge, nil, nil); err != nil {
				t.Fatal(err)
			}
			output, err := engine.Run(context.Background(), "load", input, directory, bridge, nil, nil)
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
			if (!module && fetches != 1) || (module && fetches != 0) {
				t.Fatalf("Native request/output path repeated or skipped work: fetches=%d", fetches)
			}
		})
	}
}
