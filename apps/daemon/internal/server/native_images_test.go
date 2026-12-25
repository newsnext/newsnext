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

func startNativeImageTestOrigin(t *testing.T, app *Server, handler http.HandlerFunc) *httptest.Server {
	t.Helper()
	origin := httptest.NewServer(handler)
	t.Cleanup(origin.Close)
	app.imageTransport = requestTransport{queue: app.imageQueue, base: origin.Client().Transport}
	return origin
}

func TestNativeImagesUseNetworkPolicyAndSeparateQueue(t *testing.T) {
	app := browserTestApp(t)
	imageTestSource(t, app, "https://example.test/")
	var calls atomic.Int32
	origin := startNativeImageTestOrigin(t, app, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.Header().Set("Content-Type", "image/png")
		io.WriteString(w, "native")
	})
	release, err := app.networkQueue.acquire(context.Background(), origin.URL+"/feed")
	if err != nil {
		t.Fatal(err)
	}
	defer release()
	if _, _, err := app.loadImage(t.Context(), origin.URL+"/avatar.png", "missing:feed", ""); err == nil || errorValue(err).Code != "FEED_NOT_FOUND" || calls.Load() != 0 {
		t.Fatalf("Unknown Feed should fail before sending the image request: %v", err)
	}
	for _, feedID := range []string{"images:cached", ""} {
		w := httptest.NewRecorder()
		if err := app.image(w, httptest.NewRequest(http.MethodPost, "/", nil), origin.URL+"/avatar.png", feedID, ""); err != nil {
			t.Fatal(err)
		}
		if w.Body.String() != "native" || w.Header().Get("X-NewsNext-Image-Transport") != networkDirect {
			t.Fatal("Native image did not use daemon", w)
		}
	}
	if calls.Load() != 1 {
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
	origin := startNativeImageTestOrigin(t, app, func(w http.ResponseWriter, r *http.Request) {
		started <- struct{}{}
		select {
		case <-release:
		case <-r.Context().Done():
			return
		}
		w.Header().Set("Content-Type", "image/png")
		io.WriteString(w, "native")
	})
	defer finish()
	done := make(chan error, 2)
	for _, name := range []string{"first", "second"} {
		go func() {
			done <- app.image(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/", nil), origin.URL+"/"+name+".png", "", "")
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

func TestNativeImageErrorsNeverSwitchTransports(t *testing.T) {
	for _, kind := range []string{"network", "html", "status"} {
		t.Run(kind, func(t *testing.T) {
			app := browserTestApp(t)
			app.imageTransport = requestRoundTripper(func(request *http.Request) (*http.Response, error) {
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
			var browserCalls atomic.Int32
			connectTestBrowser(t, app, "one", func(_ context.Context, name string, _ Object) (any, error) {
				if name == "browser.fetch" {
					browserCalls.Add(1)
				}
				return nil, nil
			})
			if _, _, err := app.loadImage(t.Context(), "https://cdn.test/avatar.png", "", ""); err == nil || browserCalls.Load() != 0 {
				t.Fatal("Native image failure triggered a browser request", err)
			}
		})
	}
}

func TestNativeImageLimitsDoNotTriggerBrowserRetry(t *testing.T) {
	app := browserTestApp(t)
	var browserCalls atomic.Int32
	connectTestBrowser(t, app, "one", func(context.Context, string, Object) (any, error) { browserCalls.Add(1); return nil, nil })
	origin := startNativeImageTestOrigin(t, app, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/redirect" {
			http.Redirect(w, r, "https://user:secret@image.test/avatar.png", http.StatusFound)
			return
		}
		w.Header().Set("Content-Type", "image/png")
		io.WriteString(w, strings.Repeat("x", (16<<20)+1))
	})
	for _, path := range []string{"/redirect", "/large"} {
		err := app.image(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/", nil), origin.URL+path, "", "")
		if err == nil {
			t.Fatal("Invalid native image was retried", err)
		}
	}
	if browserCalls.Load() != 0 {
		t.Fatal("Invalid images reached browser")
	}
}

func TestDirectImageTransportRejectsLocalDestinationBeforeSending(t *testing.T) {
	app := browserTestApp(t)
	var requests atomic.Int32
	origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		requests.Add(1)
		w.Header().Set("Content-Type", "image/png")
		io.WriteString(w, "image")
	}))
	t.Cleanup(origin.Close)
	for _, address := range []string{origin.URL, strings.Replace(origin.URL, "127.0.0.1", "localhost", 1)} {
		_, _, err := app.loadImage(t.Context(), address+"/image.png", "", "")
		if err == nil || errorValue(err).Message != "Image proxy requires a public destination" {
			t.Fatalf("Expected destination rejection for %s, got %v", address, err)
		}
	}
	if requests.Load() != 0 {
		t.Fatal("Direct image request reached a local origin")
	}
}

func TestImageDialAddressPolicy(t *testing.T) {
	for _, address := range []string{"8.8.8.8:443", "[2606:4700::1111]:443", "[::ffff:8.8.8.8]:443"} {
		if err := checkImageDialAddress(address); err != nil {
			t.Fatalf("Public address %s was rejected: %v", address, err)
		}
	}
	for _, address := range []string{
		"127.0.0.1:443", "[::1]:443", "[::ffff:127.0.0.1]:443", "[::ffff:192.168.1.1]:443", "100.64.0.1:443", "169.254.1.1:443",
		"[fc00::1]:443", "[fe80::1%eth0]:443", "[64:ff9b::a00:1]:443", "[2002::1]:443", "198.18.0.1:443", "[2001:db8::1]:443",
		"example.test:443",
	} {
		if err := checkImageDialAddress(address); err == nil {
			t.Fatalf("Nonpublic address %s passed", address)
		}
	}
}
