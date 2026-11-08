package server

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestNativeImageWorksOfflineWithoutSourceResolutionOrFeedLimits(t *testing.T) {
	app := browserTestApp(t)
	imageTestSource(t, app, "https://example.test/")
	var calls atomic.Int32
	origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.Header().Set("Content-Type", "image/png")
		io.WriteString(w, "native")
	}))
	defer origin.Close()
	release, err := app.networkQueue.acquire(context.Background(), origin.URL+"/feed")
	if err != nil {
		t.Fatal(err)
	}
	defer release()
	// The image host is outside this Feed's network capability. The definition
	// must remain unresolved, and even a missing Feed cannot gate public images.
	for _, feedID := range []string{"images:cached", "missing:feed", ""} {
		w := httptest.NewRecorder()
		if err := app.image(w, httptest.NewRequest(http.MethodPost, "/", nil), origin.URL+"/avatar.png", feedID); err != nil {
			t.Fatal(err)
		}
		if w.Body.String() != "native" || w.Header().Get("X-NewsNext-Image-Transport") != "daemon" {
			t.Fatal("Native image did not use daemon", w)
		}
	}
	if calls.Load() != 1 || len(app.catalog.Feeds()) != 0 {
		t.Fatal("Native cache or Source independence failed", calls.Load())
	}
}

func TestNativeImagesRunConcurrentlyAndSurviveBrowserSelection(t *testing.T) {
	app := browserTestApp(t)
	var browserCalls atomic.Int32
	handler := func(context.Context, string, Object) (any, error) { browserCalls.Add(1); return nil, nil }
	connectTestBrowser(t, app, "one", handler)
	connectTestBrowser(t, app, "two", handler)
	started, release := make(chan struct{}, 2), make(chan struct{})
	var once sync.Once
	finish := func() { once.Do(func() { close(release) }) }
	origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		started <- struct{}{}
		select {
		case <-release:
		case <-r.Context().Done():
			return
		}
		w.Header().Set("Content-Type", "image/png")
		io.WriteString(w, "native")
	}))
	defer origin.Close()
	defer finish()
	done := make(chan error, 2)
	for _, name := range []string{"first", "second"} {
		go func() {
			done <- app.image(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/", nil), origin.URL+"/"+name+".png", "")
		}()
	}
	for range 2 {
		select {
		case <-started:
		case <-time.After(2 * time.Second):
			t.Fatal("Images were serialized behind a Feed request policy")
		}
	}
	if _, err := app.browsers.Select("two"); err != nil {
		t.Fatal(err)
	}
	finish()
	for range 2 {
		if err := <-done; err != nil {
			t.Fatal("Browser selection canceled native image", err)
		}
	}
	if browserCalls.Load() != 0 {
		t.Fatal("Successful native images reached browser")
	}
}

func TestNativeImageFallsBackForNetworkErrorsAndNonImages(t *testing.T) {
	for _, kind := range []string{"network", "html", "status"} {
		t.Run(kind, func(t *testing.T) {
			app := browserTestApp(t)
			app.imageClient.Transport = requestRoundTripper(func(request *http.Request) (*http.Response, error) {
				if kind == "network" {
					return nil, context.DeadlineExceeded
				}
				response := testHTTPResponse(request.URL.String(), 200, []byte("sign in"))
				response.Header.Set("Content-Type", "text/html")
				if kind == "status" {
					response.StatusCode = 403
				}
				return response, nil
			})
			connectTestBrowser(t, app, "one", func(_ context.Context, name string, input Object) (any, error) {
				if name != "browser.fetch" {
					return nil, nil
				}
				response := testHTTPResponse(text(input["url"]), 200, []byte("browser"))
				response.Header.Set("Content-Type", "image/png")
				return response, nil
			})
			w := httptest.NewRecorder()
			// Missing Source/rules do not act as an image access restriction.
			if err := app.image(w, httptest.NewRequest(http.MethodPost, "/", nil), "https://cdn.test/avatar.png", "missing:feed"); err != nil {
				t.Fatal(err)
			}
			if w.Body.String() != "browser" || w.Header().Get("X-NewsNext-Image-Transport") != "browser" {
				t.Fatal("Browser fallback was not used", w)
			}
		})
	}
}

func TestNativeImageLimitsDoNotTriggerBrowserRetry(t *testing.T) {
	app := browserTestApp(t)
	var browserCalls atomic.Int32
	connectTestBrowser(t, app, "one", func(context.Context, string, Object) (any, error) { browserCalls.Add(1); return nil, nil })
	origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/redirect" {
			http.Redirect(w, r, "https://user:secret@image.test/avatar.png", http.StatusFound)
			return
		}
		w.Header().Set("Content-Type", "image/png")
		io.WriteString(w, strings.Repeat("x", (16<<20)+1))
	}))
	defer origin.Close()
	for _, path := range []string{"/redirect", "/large"} {
		err := app.image(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/", nil), origin.URL+path, "")
		if err == nil || errorValue(err).Code != "INVALID_PARAMS" {
			t.Fatal("Invalid native image was retried", err)
		}
	}
	if browserCalls.Load() != 0 {
		t.Fatal("Invalid images reached browser")
	}
}
