package server

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"newsnext/server/internal/script"
)

func TestTransportRetryPolicy(t *testing.T) {
	app := browserTestApp(t)
	// Keep the single slot so a retry has to release the previous body first.
	app.networkQueue = newRequestQueue(t.Context(), requestPolicy{concurrency: 1})
	const host = "retry.example"
	const base = "https://" + host + "/"
	rules := []feedNetworkRule{
		{Host: host, PathPrefix: "/direct", Transport: networkDirect},
		{Host: host, PathPrefix: "/background", Transport: networkExtensionFetch},
		{Host: host, PathPrefix: "/tab", Transport: networkExtensionFetch, Context: base},
		{Host: host, PathPrefix: "/render", Transport: networkExtensionRender, WaitFor: "article"},
	}

	var calls atomic.Int32
	reply := func(route, address string) (*http.Response, error) {
		code, ok := strings.CutPrefix(address, base+route+"/")
		if !ok {
			return nil, fmt.Errorf("unexpected %s request for %s", route, address)
		}
		calls.Add(1)
		switch code {
		case "503":
			response := testHTTPResponse(address, http.StatusServiceUnavailable, []byte("busy"))
			response.Header.Set("Retry-After", "0")
			return response, nil
		case "BROWSER_REQUEST_FAILED":
			return nil, errors.New("unclassified browser failure")
		default:
			return nil, fail(code, "browser fetch failed")
		}
	}
	app.httpClient.Transport = requestTransport{queue: app.networkQueue, base: requestRoundTripper(func(request *http.Request) (*http.Response, error) {
		return reply("direct", request.URL.String())
	})}
	connectTestBrowser(t, app, "retry", func(_ context.Context, name string, input Object) (any, error) {
		if name == "browser.rules" {
			return nil, nil
		}
		if name != "browser.fetch" || input["method"] != "GET" {
			return nil, fmt.Errorf("unexpected operation %s: %v", name, input)
		}
		address := text(input["url"])
		switch {
		case input["context"] == base:
			return reply("tab", address)
		case object(input["render"])["waitFor"] == "article":
			return reply("render", address)
		default:
			return reply("background", address)
		}
	})

	directory := t.TempDir()
	entry := filepath.Join(directory, "request.js")
	if err := os.WriteFile(entry, []byte(`export async function request({url, options}, ctx) {
  const response = await ctx.fetch(url, {...options, throwHttpErrors: false})
  if (response.status !== 503) throw new Error("Expected HTTP 503")
  return response
}
export async function checkFailure({url, code}, ctx) {
  const {isTimeoutError} = await import("@newsnext/sdk/fetch")
  try {
    await ctx.fetch(url, {retry: 1})
  } catch (error) {
    if (code === "BROWSER_TIMEOUT" ? !isTimeoutError(error) : error.code !== code) throw error
    return {items: []}
  }
  throw new Error("Missing browser error " + code)
}`), 0600); err != nil {
		t.Fatal(err)
	}
	for _, route := range []struct {
		name     string
		attempts int32
	}{{"direct", 2}, {"background", 2}, {"tab", 2}, {"render", 1}} {
		address := base + route.name + "/503"
		for _, test := range []struct {
			name    string
			options Object
			want    int32
		}{
			{"default", Object{}, route.attempts},
			{"disabled", Object{"retry": 0}, 1},
			{"twice", Object{"retry": 2}, 3},
		} {
			for _, method := range []string{"url", "ctx.fetch"} {
				t.Run(route.name+"/"+test.name+"/"+method, func(t *testing.T) {
					ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
					defer cancel()
					calls.Store(0)
					fetch := app.networkFetch("retry:test", rules, app.browsers.Capture(""), nil, false, nil)
					if method == "url" {
						open, err := compileLoaderInput(Object{"url": address, "fetchOptions": test.options}, "", nil)
						if err != nil {
							t.Fatal(err)
						}
						_, _, err = open(ctx, nil, fetch, nil)
						if err == nil || errorValue(err).Code != "HTTP_ERROR" || !strings.Contains(err.Error(), "503") {
							t.Fatalf("expected HTTP 503, got %v", err)
						}
					} else {
						input := Object{"module": entry, "exportName": "request", "params": Object{"url": address, "options": test.options}}
						result, err := app.engine.Run(ctx, "request", input, directory, script.Host{Fetch: fetch})
						if err != nil || string(result.Body) != "busy" {
							t.Fatalf("unexpected final response %q, %v", result.Body, err)
						}
					}
					if got := calls.Load(); got != test.want {
						t.Fatalf("got %d attempts, want %d", got, test.want)
					}
				})
			}
		}
	}

	source := &Source{Directory: directory, Modules: sourceModulePaths{"./request.js": entry}}
	plan := sourceLoader{module: "./request.js", exportName: "checkFailure"}
	// Explicitly allow retries on all routes, including render, so these cases
	// test RPC error classification independently of transport defaults.
	for _, test := range []struct {
		route, code string
		want        int32
	}{
		{"background", "BROWSER_NETWORK_TRANSIENT", 2},
		{"background", "BROWSER_FETCH_FAILED", 1},
		{"background", "BROWSER_REQUEST_FAILED", 1},
		{"background", "BROWSER_TIMEOUT", 1},
		{"background", "BROWSER_PERMISSION_DENIED", 1},
		{"background", "BROWSER_ABORTED", 1},
		{"background", "BROWSER_INVALID_REQUEST", 1},
		{"background", "BROWSER_RESPONSE_TOO_LARGE", 1},
		{"tab", "BROWSER_TAB_CLOSED", 1},
		{"tab", "BROWSER_TAB_UNAVAILABLE", 1},
		{"render", "BROWSER_RENDER_FAILED", 1},
		{"render", "BROWSER_SELECTOR_NOT_FOUND", 1},
	} {
		for _, method := range []string{"url", "ctx.fetch"} {
			t.Run(test.code+"/"+method, func(t *testing.T) {
				ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
				defer cancel()
				calls.Store(0)
				fetch := app.networkFetch("retry:test", rules, app.browsers.Capture(""), nil, false, nil)
				url := base + test.route + "/" + test.code
				if method == "url" {
					_, err := fetchLoaderInput(ctx, url, Object{"retry": 1}, fetch)
					if err == nil || errorValue(err).Code != test.code {
						t.Fatalf("got %v, want %s", err, test.code)
					}
				} else {
					_, err := plan.run(ctx, app.engine, source, Object{"url": url, "code": test.code}, nil, script.Host{Fetch: fetch}, nil, nil)
					if err != nil {
						t.Fatal(err)
					}
				}
				if got := calls.Load(); got != test.want {
					t.Fatalf("got %d attempts, want %d", got, test.want)
				}
			})
		}
	}
}
