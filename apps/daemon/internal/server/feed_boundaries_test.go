package server

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"newsnext/server/internal/script"
)

func TestFeedExecutionBoundaries(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := script.New(resources)
	defer engine.Close()
	for _, test := range []struct {
		kind, loader, body string
		fetches            int
	}{
		{"custom", `{type:'custom',load:async()=>({items:[{title:'Post',url:'/post'}]})}`, "", 0},
		{"json", `{type:'json',url:'/feed',items:'rows',fields:{title:'title',url:'url'}}`, `{"rows":[{"title":"Post","url":"/post"}]}`, 1},
		{"rss", `{type:'rss',url:'/feed'}`, `<feed><entry><title>Post</title><link href='/post'/></entry></feed>`, 1},
	} {
		for _, count := range []int{1, 16, 64} {
			t.Run(fmt.Sprintf("%s/feeds=%d", test.kind, count), func(t *testing.T) {
				directory := t.TempDir()
				entry := filepath.Join(directory, "source.mjs")
				var others strings.Builder
				for index := 1; index < count; index++ {
					// Valid Source schema, deliberately invalid at unrelated Feed template compilation.
					fmt.Fprintf(&others, ",other_%d:{metadata:{title:'{{ scope.item }}'},loader:{type:'rss',url:'/other'}}", index)
				}
				code := `export default {title:'Example',color:'blue',defaults:{baseUrl:'https://example.test/'},feeds:{feed:{loader:` + test.loader + `}` + others.String() + `}}`
				if err := os.WriteFile(entry, []byte(code), 0600); err != nil {
					t.Fatal(err)
				}
				fetches := 0
				host := script.Host{Call: func(ctx context.Context, method string, _ json.RawMessage) (any, error) {
					expected := "source.fetch"
					if test.kind == "rss" {
						expected = "source.fetchRss"
					}
					if method != expected {
						return nil, fmt.Errorf("Unexpected application bridge: %s", method)
					}
					fetches++
					response, err := sourceFetchResponse(ctx, method, raw(Object{"url": "https://example.test/feed", "status": 200, "statusText": "OK", "headers": [][]string{{"content-type", "application/octet-stream"}}, "body": base64.StdEncoding.EncodeToString([]byte(test.body))}))
					if test.kind == "rss" && err == nil {
						var handoff Object
						if err := json.Unmarshal(response, &handoff); err != nil {
							return nil, err
						}
						if handoff["body"] != "" || handoff["feed"] == nil {
							return nil, fmt.Errorf("RSS crossed the VM boundary as raw bytes")
						}
					}
					return response, err
				}}
				output, err := engine.Run(context.Background(), "load", Object{"sourceId": "example", "entry": entry, "feedKey": "feed"}, directory, host, nil, nil)
				if err != nil {
					t.Fatal(err)
				}
				load, err := finalizeFeedCollection(context.Background(), output.Collected)
				if err != nil || len(load.Result.Items) != 1 {
					t.Fatalf("Invalid collection: %v", err)
				}
				if fetches != test.fetches {
					t.Fatalf("Bridge count: fetch=%d, want %d", fetches, test.fetches)
				}
				if count > 1 {
					_, err := engine.Run(context.Background(), "catalog", Object{"sourceId": "example", "entry": entry}, directory, host, nil, nil)
					if err == nil || !strings.Contains(err.Error(), "scope.item") {
						t.Fatalf("Catalog skipped validation of other Feeds: %v", err)
					}
				}
			})
		}
	}
}

func TestCollectedFeedResultLimit(t *testing.T) {
	_, err := finalizeFeedCollection(context.Background(), Object{"result": Object{"items": []any{Object{"title": "Post", "url": "/post", "content": Object{"text": strings.Repeat("x", 16<<20)}}}}})
	if err == nil || !strings.Contains(err.Error(), "exceeds 16 MiB") {
		t.Fatalf("Collection size limit was lost: %v", err)
	}
}

func TestCollectedFeedGetterError(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := script.New(resources)
	defer engine.Close()
	directory := t.TempDir()
	entry := filepath.Join(directory, "source.mjs")
	code := `export default {title:'Example',color:'blue',feeds:{feed:{loader:{type:'custom',load:async()=>({items:[{title:'Post',url:'/post',stats:{get likes(){throw Object.assign(new Error('Login required'),{code:'SOURCE_LOGIN_REQUIRED',loginUrl:'https://example.test/login'})}}}]})}}}}`
	if err := os.WriteFile(entry, []byte(code), 0600); err != nil {
		t.Fatal(err)
	}
	_, err := engine.Run(context.Background(), "load", Object{"sourceId": "example", "entry": entry, "feedKey": "feed"}, directory, script.Host{}, nil, nil)
	failure, ok := err.(*script.Error)
	if !ok || failure.Code != "SOURCE_LOGIN_REQUIRED" || failure.Message != "Login required" || failure.LoginURL != "https://example.test/login" {
		t.Fatalf("Structured capture error lost: %#v", err)
	}
}
