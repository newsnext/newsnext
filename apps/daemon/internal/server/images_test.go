package server

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func rejectNativeImages(app *Server) *atomic.Int32 {
	calls := &atomic.Int32{}
	app.imageClient.Transport = requestTransport{queue: app.imageQueue, base: requestRoundTripper(func(request *http.Request) (*http.Response, error) {
		calls.Add(1)
		return testHTTPResponse(request.URL.String(), http.StatusForbidden, nil), nil
	})}
	return calls
}

func TestImageRejectsInvalidURLs(t *testing.T) {
	for _, address := range []string{"https://user:secret@image.example.test/a.png", "file:///tmp/a.png", "data:image/png;base64,AA=="} {
		err := (&Server{}).image(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/", nil), address, "")
		if err == nil || errorValue(err).Code != "INVALID_PARAMS" {
			t.Fatalf("Invalid image URL accepted: %q, %v", address, err)
		}
	}
}

func TestImageExposesTransportToCrossOriginClients(t *testing.T) {
	t.Setenv("NEWSNEXT_WEB_PORT", "0")
	resources, _ := filepath.Abs("../../dist")
	for _, transport := range []string{"daemon", "browser"} {
		t.Run(transport, func(t *testing.T) {
			app, err := Start(Options{Root: t.TempDir(), Resources: resources, Create: true, DesktopToken: "image-test-session", FrontendOrigin: "http://127.0.0.1:3012"})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { app.Close(context.Background()) })
			imageResponse := func(address string) *http.Response {
				response := testHTTPResponse(address, http.StatusOK, []byte("image"))
				response.Header.Set("Content-Type", "image/png")
				return response
			}
			if transport == "daemon" {
				app.imageClient.Transport = requestRoundTripper(func(request *http.Request) (*http.Response, error) {
					return imageResponse(request.URL.String()), nil
				})
			} else {
				rejectNativeImages(app)
				connectTestBrowser(t, app, "images", func(_ context.Context, _ string, input Object) (any, error) {
					return imageResponse(text(input["url"])), nil
				})
			}
			for _, origin := range []string{"mygo://localhost", "http://127.0.0.1:3012", "https://web.newsnext.app"} {
				t.Run(origin, func(t *testing.T) {
					request := httptest.NewRequest(http.MethodPost, app.URL()+"/api/image", strings.NewReader(`{"url":"https://example.test/mark.png"}`))
					request.RemoteAddr = "127.0.0.1:1234"
					request.Header.Set("Origin", origin)
					request.Header.Set("Authorization", "Bearer image-test-session")
					request.Header.Set("Content-Type", "application/json")
					request.Header.Set("X-NewsNext-Client", "web")
					response := httptest.NewRecorder()
					app.web.ServeHTTP(response, request)
					if response.Code != http.StatusOK || response.Body.String() != "image" {
						t.Fatalf("Image request failed: %d %s", response.Code, response.Body.String())
					}
					if response.Header().Get("Access-Control-Allow-Origin") != origin {
						t.Fatal("Image response did not allow the client origin")
					}
					if response.Header().Get("X-NewsNext-Image-Transport") != transport {
						t.Fatal("Image response has an incorrect transport")
					}
					if response.Header().Get("Access-Control-Expose-Headers") != "X-NewsNext-Image-Transport" {
						t.Fatal("Cross-origin clients cannot read the image transport header")
					}
				})
			}
		})
	}
}

func imageTestSource(t *testing.T, app *Server, referer string) {
	t.Helper()
	if err := os.MkdirAll(app.Config.Sources, 0700); err != nil {
		t.Fatal(err)
	}
	directory := filepath.Join(app.Config.Sources, "images")
	if err := os.MkdirAll(directory, 0700); err != nil {
		t.Fatal(err)
	}
	definition := Object{"title": "Images", "color": "blue", "snippets": Object{"common": Object{"capabilities": Object{"network": []string{"example.test"}}, "requestRules": []any{Object{"action": Object{"type": "modifyHeaders", "requestHeaders": []any{Object{"header": "Referer", "operation": "set", "value": referer}}}, "condition": Object{"requestDomains": []string{"example.test"}}}}}}, "feeds": []any{Object{"use": []string{"common"}, "id": "cached", "loader": Object{"type": "custom", "load": "./loaders.js#loadFeed"}}}}
	if err := writePrivate(filepath.Join(directory, "source.json"), definition); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(directory, "loaders.js"), []byte(`export function loadFeed(){throw new Error("Feed must not execute")}`), 0600); err != nil {
		t.Fatal(err)
	}
	if err := app.catalog.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
}

func TestImageResolvesRulesWithoutFeedExecutionAndScopesCache(t *testing.T) {
	app := browserTestApp(t)
	nativeCalls := rejectNativeImages(app)
	imageTestSource(t, app, "https://first.test/")
	if len(app.catalog.Feeds()) != 0 {
		t.Fatal("Source was eagerly resolved")
	}
	var fetches, updates atomic.Int32
	handler := func(_ context.Context, name string, input Object) (any, error) {
		if name == "browser.rules" {
			updates.Add(1)
			if !strings.Contains(canonical(input), "Referer") {
				return nil, invalid("Missing Source rules")
			}
			return nil, nil
		}
		if updates.Load() == 0 {
			return nil, invalid("Fetch ran before rules")
		}
		fetches.Add(1)
		response := testHTTPResponse(text(input["url"]), 200, []byte("image"))
		response.Header.Set("Content-Type", "image/png")
		return response, nil
	}
	connectTestBrowser(t, app, "one", handler)
	load := func() {
		t.Helper()
		response := httptest.NewRecorder()
		if err := app.image(response, httptest.NewRequest(http.MethodPost, "/", nil), "https://example.test/avatar.png", "images:cached"); err != nil {
			t.Fatal(err)
		}
		if response.Body.String() != "image" || response.Header().Get("Cache-Control") != "no-store" {
			t.Fatal("Unexpected image response", response)
		}
	}
	load()
	load()
	if fetches.Load() != 1 || updates.Load() != 1 {
		t.Fatal("Image cache or rule preparation failed", fetches.Load(), updates.Load())
	}
	imageTestSource(t, app, "https://second.test/")
	load()
	if fetches.Load() != 2 || updates.Load() != 2 {
		t.Fatal("Rule change reused cached image", fetches.Load(), updates.Load())
	}
	connectTestBrowser(t, app, "two", handler)
	if _, err := app.browsers.Select("two"); err != nil {
		t.Fatal(err)
	}
	load()
	if fetches.Load() != 3 || updates.Load() != 3 {
		t.Fatal("Browser switch reused cached image or rules")
	}
	app.browsers.Capture().client.peer.Close()
	connectTestBrowser(t, app, "two", handler)
	if _, err := app.browsers.Select("two"); err != nil {
		t.Fatal(err)
	}
	load()
	if fetches.Load() != 4 || updates.Load() != 4 {
		t.Fatal("Reconnected browser reused the previous session's image or rules")
	}
	if nativeCalls.Load() != 1 {
		t.Fatal("Repeated protected images retried native fetch", nativeCalls.Load())
	}
}

func TestImageCoalescesRequestsAndCancelsOnBrowserSwitch(t *testing.T) {
	app := browserTestApp(t)
	rejectNativeImages(app)
	releaseFeed, err := app.networkQueue.acquire(context.Background(), "https://example.test/feed")
	if err != nil {
		t.Fatal(err)
	}
	defer releaseFeed()
	started, release, canceled := make(chan struct{}, 2), make(chan struct{}), make(chan struct{}, 2)
	var fetches atomic.Int32
	connectTestBrowser(t, app, "one", func(ctx context.Context, _ string, input Object) (any, error) {
		fetches.Add(1)
		started <- struct{}{}
		if strings.Contains(text(input["url"]), "b.png") {
			<-ctx.Done()
			canceled <- struct{}{}
			return nil, ctx.Err()
		}
		select {
		case <-release:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
		response := testHTTPResponse(text(input["url"]), 200, []byte("image"))
		response.Header.Set("Content-Type", "image/png")
		return response, nil
	})
	connectTestBrowser(t, app, "two", func(context.Context, string, Object) (any, error) { return nil, nil })
	load := func(address string, done chan error) {
		done <- app.image(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/", nil), address, "")
	}
	done := make(chan error, 2)
	go load("https://example.test/a.png", done)
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("Image did not start")
	}
	go load("https://example.test/a.png", done)
	deadline := time.Now().Add(time.Second)
	for {
		app.images.mu.Lock()
		waiters := 0
		for _, call := range app.images.pending {
			waiters += call.waiters
		}
		app.images.mu.Unlock()
		if waiters == 2 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("Identical image requests were not joined")
		}
		time.Sleep(time.Millisecond)
	}
	close(release)
	for range 2 {
		if err := <-done; err != nil {
			t.Fatal(err)
		}
	}
	if fetches.Load() != 1 {
		t.Fatal("Duplicate upstream image fetch", fetches.Load())
	}
	// A different URL must not remain queued/running after selection changes.
	go load("https://example.test/b.png", done)
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("Second image did not start")
	}
	if _, err := app.browsers.Select("two"); err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("Stale image succeeded")
		}
	case <-time.After(3 * time.Second):
		t.Fatal("Image did not cancel")
	}
	select {
	case <-canceled:
	case <-time.After(3 * time.Second):
		t.Fatal("Extension fetch did not cancel")
	}
}

func TestImageRejectsUpstreamFailuresAndOversize(t *testing.T) {
	app := browserTestApp(t)
	rejectNativeImages(app)
	connectTestBrowser(t, app, "one", func(_ context.Context, _ string, input Object) (any, error) {
		response := testHTTPResponse(text(input["url"]), 200, []byte("image"))
		response.Header.Set("Content-Type", "image/png")
		switch {
		case strings.Contains(text(input["url"]), "status"):
			response.StatusCode = 403
		case strings.Contains(text(input["url"]), "html"):
			response.Header.Set("Content-Type", "text/html")
		case strings.Contains(text(input["url"]), "large"):
			response.Body = io.NopCloser(strings.NewReader(strings.Repeat("x", (16<<20)+1)))
		}
		return response, nil
	})
	for _, host := range []string{"status", "html", "large"} {
		if err := app.image(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/", nil), "https://"+host+".test/a.png", ""); err == nil {
			t.Fatal("Invalid image accepted", host)
		}
	}
}
