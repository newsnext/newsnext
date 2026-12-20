package server

import (
	"context"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
)

func TestCollectorPersistsLongRetryAfterPerStream(t *testing.T) {
	app := builtinRSSTestServer(t)
	app.catalog = testCatalog(t)
	app.Config, app.logs = app.catalog.config, app.catalog.logs
	app.engine = testSourceEngine(t, app.catalog)
	manifest := `{
		"title": "Retry", "color": "blue",
		"snippets": {"_": {"network": [{"host": "retry.example"}]}},
		"feeds": [
			{"id": "native", "loader": {"type": "rss", "url": "https://retry.example/native"}},
			{"id": "script", "loader": {"type": "custom", "load": "./loaders.mjs#load"}},
			{"id": "other", "loader": {"type": "rss", "url": "https://retry.example/other"}}
		]
	}`
	if err := writePrivateBytes(filepath.Join(app.Config.Sources, "retry.json"), []byte(manifest)); err != nil {
		t.Fatal(err)
	}
	module := `export async function load(_, ctx) {
		await ctx.fetch("https://retry.example/script")
		return {items: []}
	}`
	if err := writePrivateBytes(filepath.Join(app.Config.Sources, "loaders.mjs"), []byte(module)); err != nil {
		t.Fatal(err)
	}
	if err := app.catalog.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}

	// Bound a regression that sleeps through Retry-After without changing the request deadline.
	ctx, cancel := context.WithCancel(app.ctx)
	defer cancel()
	app.ctx = ctx
	guard := time.AfterFunc(5*time.Second, cancel)
	defer guard.Stop()
	collector := newCollector(app)
	boardID := app.workspace.Read().Data.BoardOrder[0]
	for _, tc := range []struct {
		id     string
		status int
		delay  int64
	}{
		{"native", http.StatusTooManyRequests, 120_000},
		{"script", http.StatusServiceUnavailable, 120_000},
		{"other", http.StatusNotFound, 60_000},
	} {
		t.Run(tc.id, func(t *testing.T) {
			var calls atomic.Int32
			app.httpClient = &http.Client{Transport: requestRoundTripper(func(req *http.Request) (*http.Response, error) {
				calls.Add(1)
				if req.URL.Path != "/"+tc.id {
					t.Errorf("Unexpected collection request: %s", req.URL)
				}
				response := testHTTPResponse(req.URL.String(), tc.status, []byte("busy"))
				if tc.id != "other" {
					response.Header.Set("Retry-After", "120")
				}
				return response, nil
			})}
			created, err := app.action(t.Context(), ActionDescriptor{Name: "liveCard.create", Kind: "mutation"}, Object{"boardId": boardID, "feedId": "retry:" + tc.id})
			if err != nil {
				t.Fatal(err)
			}
			card := app.workspace.Read().Data.LiveCards[text(object(created)["cardId"])]
			start := now()
			collector.tick()
			collector.workers.Wait()
			if ctx.Err() != nil || calls.Load() != 1 {
				t.Fatalf("Expected one prompt request, got %d calls, ctx=%v", calls.Load(), ctx.Err())
			}
			collector.save()
			var state string
			if err := app.database.history.QueryRow("SELECT state_json FROM collection_policies WHERE stream_key=?", collector.key(card)).Scan(&state); err != nil {
				t.Fatal(err)
			}
			var policy collectionPolicy
			if err := json.Unmarshal([]byte(state), &policy); err != nil {
				t.Fatal(err)
			}
			if policy.Outcome == nil || *policy.Outcome != "error" || policy.Error == nil || !strings.Contains(*policy.Error, strconv.Itoa(tc.status)) {
				t.Fatalf("Expected HTTP %d failure: %s", tc.status, state)
			}
			if policy.Next < start+tc.delay || policy.Next > now()+tc.delay+1000 {
				t.Fatalf("Expected a %d ms delay, got %d ms: %s", tc.delay, policy.Next-start, state)
			}
			policy.Interval = 60_000
			policy.restore()
			if policy.Next < start+tc.delay {
				t.Errorf("Restoring the policy shortened the delay to %d ms", policy.Next-start)
			}
		})
	}
}

func TestBrowserRequestBackoff(t *testing.T) {
	for _, code := range []string{"BROWSER_NETWORK_TRANSIENT", "BROWSER_TIMEOUT", "BROWSER_FETCH_FAILED", "BROWSER_TAB_CLOSED"} {
		p := newPolicy()
		for _, delay := range []int64{60_000, 120_000, 240_000, 480_000, 600_000, 600_000} {
			p.failed(fail(code, "request failed"))
			if p.Next-*p.Attempt != delay || p.waitBrowser {
				t.Fatalf("%s should retry in %d ms: %+v", code, delay, p)
			}
		}
		p.cached()
		p.failed(fail(code, "request failed"))
		if p.Next-*p.Attempt != 60_000 {
			t.Fatalf("%s did not reset after recovery", code)
		}
	}
}

func TestCollectorResumesMixedFeedAfterReconnect(t *testing.T) {
	app := browserTestApp(t)
	manifest := `{
		"title": "Mixed", "color": "blue",
		"feeds": [{
			"id": "news",
			"network": [{"host": "direct.example"}, {"host": "browser.example", "transport": "extension.fetch"}],
			"loader": {"type": "rss", "url": "https://browser.example/feed"}
		}]
	}`
	if err := writePrivateBytes(filepath.Join(app.Config.Sources, "mixed.json"), []byte(manifest)); err != nil {
		t.Fatal(err)
	}
	if err := app.catalog.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	events, cancel := app.Subscribe()
	defer cancel()
	boardID := app.workspace.Read().Data.BoardOrder[0]
	if _, err := app.action(t.Context(), ActionDescriptor{Name: "liveCard.create", Kind: "mutation"},
		Object{"boardId": boardID, "feedId": "mixed:news"}); err != nil {
		t.Fatal(err)
	}

	awaitActivity := func(want string) {
		t.Helper()
		timer := time.NewTimer(4 * time.Second)
		defer timer.Stop()
		for {
			status, err := app.collection.Status(t.Context())
			if err != nil {
				t.Fatal(err)
			}
			streams := array(object(status)["streams"])
			if len(streams) == 1 && object(streams[0])["activity"] == want {
				return
			}
			select {
			case <-events:
			case <-timer.C:
				t.Fatalf("Expected %s: %s", want, raw(status))
			}
		}
	}

	app.collection.tick()
	awaitActivity("paused")
	app.collection.tick()
	awaitActivity("paused")
	var requests atomic.Int32
	connectTestBrowser(t, app, "mixed", func(_ context.Context, name string, input Object) (any, error) {
		if name != "browser.fetch" {
			return nil, nil
		}
		requests.Add(1)
		return testHTTPResponse(text(input["url"]), 200, []byte(`<rss><channel><item><title>Post</title><link>https://browser.example/post</link></item></channel></rss>`)), nil
	})
	awaitActivity("scheduled")
	if requests.Load() != 1 {
		t.Fatalf("Expected one request on reconnect, got %d", requests.Load())
	}
}
