package script

import (
	"context"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"

	"newsnext/server/internal/requestpolicy"
)

type observedBody struct {
	io.Reader
	closed bool
}

func (b *observedBody) Close() error { b.closed = true; return nil }

func TestDeniedFetchClosesBody(t *testing.T) {
	for _, policy := range []string{"", "invalid"} {
		body := &observedBody{Reader: strings.NewReader("unused")}
		request, err := http.NewRequestWithContext(t.Context(), "POST", "https://example.test/", body)
		if err != nil {
			t.Fatal(err)
		}
		transport := scriptFetchTransport{}
		if policy != "" {
			request.Header.Set(policyHeader, policy)
			transport.fetch = requestpolicy.Standard(fetchRoute("browser").RoundTrip)
		}
		if _, err := transport.RoundTrip(request); err == nil || !body.closed {
			t.Fatalf("Rejected request: policy=%q err=%v closed=%v", policy, err, body.closed)
		}
	}
}

func TestFetchHostBoundary(t *testing.T) {
	for _, mode := range []string{"success", "status", "missing-response", "missing-body", "login-error"} {
		t.Run(mode, func(t *testing.T) {
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			request, _ := http.NewRequestWithContext(ctx, "GET", "https://example.test/feed", nil)
			request.Header.Set(policyHeader, "0,0")
			request.Header.Set("X-NewsNext-Transport", "context")
			body := &observedBody{Reader: strings.NewReader("<rss/>")}
			host := Host{Fetch: requestpolicy.Standard(func(forwarded *http.Request) (*http.Response, error) {
				if forwarded.Context() != ctx || forwarded.Header.Get("X-NewsNext-Transport") != "" {
					t.Fatal("Fetch lost context or leaked transport headers")
				}
				if mode == "missing-response" {
					return nil, nil
				}
				response := &http.Response{StatusCode: 200, Header: http.Header{"Content-Encoding": []string{"gzip"}, "Content-Length": []string{"99"}}, Body: body, Request: forwarded, ContentLength: 99}
				if mode == "status" {
					response.StatusCode = 404
				}
				if mode == "missing-body" {
					response.Body = nil
				}
				if mode == "login-error" {
					return response, &Error{Code: "FEED_LOGIN_REQUIRED", Message: "Sign in", LoginURL: "https://example.test/login"}
				}
				return response, nil
			})}
			response, err := (scriptFetchTransport{fetch: host.Fetch}).RoundTrip(request)
			wantError := mode == "missing-response"
			if (err != nil) != wantError {
				t.Fatalf("Unexpected fetch error: %v", err)
			}
			if response != nil {
				defer response.Body.Close()
			}
			if mode == "success" || mode == "status" {
				if body.closed || response.Header.Get("Content-Encoding") != "gzip" || response.Header.Get("Content-Length") != "99" {
					t.Fatal("Transport must leave the original body and headers to the consumer")
				}
				data, err := io.ReadAll(response.Body)
				if err != nil || string(data) != "<rss/>" {
					t.Fatal(err, string(data))
				}
				if err := response.Body.Close(); err != nil || !body.closed {
					t.Fatal("Response did not release original stream", err)
				}
			}
			if mode == "missing-body" && response.Body != http.NoBody {
				t.Fatal("Missing response body was not normalized")
			}
			if mode == "login-error" {
				var failure Error
				if err := json.Unmarshal([]byte(response.Header.Get("X-Newsnext-Error")), &failure); err != nil || failure.Code != "FEED_LOGIN_REQUIRED" || failure.LoginURL == "" {
					t.Fatal("Structured fetch error lost")
				}
			}
			if mode == "login-error" && !body.closed {
				t.Fatal("Failed response body was not closed")
			}
		})
	}
}

func TestParseFetchPolicy(t *testing.T) {
	for _, header := range []string{"", "no", "10000", "10000,-1", "0,64", "0,1,2", "2147483648,0", "0,1.5", ",1"} {
		if _, err := parseFetchPolicy(header); err == nil {
			t.Fatalf("Accepted invalid fetch policy %q", header)
		}
	}
	for _, test := range []struct {
		header  string
		timeout time.Duration
		retry   int
	}{
		{"0,", 0, -1}, {"10000,", 10 * time.Second, -1},
		{"10000,0", 10 * time.Second, 0}, {"0,63", 0, 63},
	} {
		o, err := parseFetchPolicy(test.header)
		retry := -1
		if o.Retry != nil {
			retry = *o.Retry
		}
		if err != nil || o.Timeout != test.timeout || retry != test.retry {
			t.Fatalf("Policy %q: %v retries=%d err=%v", test.header, o.Timeout, retry, err)
		}
	}
}

type fetchRoute string

func (route fetchRoute) RoundTrip(r *http.Request) (*http.Response, error) {
	return &http.Response{StatusCode: http.StatusOK, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(string(route))), Request: r}, nil
}

func TestEvalAndActionFetchContext(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := New(resources)
	defer engine.Close()
	host := Host{Fetch: requestpolicy.Standard(fetchRoute("browser").RoundTrip)}
	t.Run("eval", func(t *testing.T) {
		// Even a caller that supplies a transport cannot grant it to eval.
		input := Object{"script": `
if (typeof client.status !== "function" || "fetch" in client) throw new Error("Invalid eval client")
if (typeof ctx !== "undefined" || typeof globalThis.fetch !== "undefined") throw new Error("Unexpected eval context")
const api = await import("@newsnext/sdk/fetch")
if ("browserFetch" in api || "contextFetch" in api) throw new Error("Unexpected SDK transport")
try {
  await api.createFetch()("https://example.test/feed")
  throw new Error("Missing fetch rejection")
} catch (error) {
  if (!(error instanceof TypeError)) throw error
}`}
		if _, err := engine.Run(t.Context(), "evaluate", input, t.TempDir(), host); err != nil {
			t.Fatal(err)
		}
	})
	t.Run("source-isolation", func(t *testing.T) {
		dir := t.TempDir()
		entry := filepath.Join(dir, "index.js")
		code := `export async function load(_, ctx) {
  if ("client" in ctx || "client" in globalThis || "__newsnextTransport" in globalThis) throw new Error("Unexpected Feed client")
  if (!(ctx.signal instanceof AbortSignal) || ctx.signal.aborted) throw new Error("Invalid execution signal")
  const url = "https://example.test/feed"
  if (await ctx.fetch(url).text() !== "browser") throw new Error("Expected host transport")
  if (typeof globalThis.fetch !== "undefined") throw new Error("Unexpected global fetch")
  return { items: [] }
}`
		if err := os.WriteFile(entry, []byte(code), 0600); err != nil {
			t.Fatal(err)
		}
		if _, err := engine.Run(t.Context(), "load", Object{"module": entry, "exportName": "load"}, dir, host); err != nil {
			t.Fatal(err)
		}
	})
	t.Run("eval-local-ctx", func(t *testing.T) {
		input := Object{"script": `const ctx = {client}; return ctx.client === client`}
		result, err := engine.Run(t.Context(), "evaluate", input, t.TempDir(), Host{})
		if err != nil || !strings.Contains(string(result.Value), `"result":true`) {
			t.Fatalf("Local ctx binding failed: %s %v", result.Value, err)
		}
	})
}

func TestScriptFetchPolicy(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := New(resources)
	defer engine.Close()
	for _, mode := range []string{"source", "widget"} {
		t.Run(mode, func(t *testing.T) {
			dir := t.TempDir()
			code := `const { isHTTPError, isTimeoutError } = await import("@newsnext/sdk/fetch")
 const api = ctx.fetch.extend({headers: { "X-Default": "base" }, searchParams: {locale:"zh", x:0}})
 const url = "https://example.test/"
 const item = await api(new Request(url + "items?keep=3&x=0", {headers:{"X-Item":"one"}}), {
   searchParams:new URLSearchParams("x=1&x=2"), retry:1
 }).json()
 if (item.value !== 42) throw new Error("Unexpected retry result")
 const posted = await api(url + "post", {method:"POST", searchParams:{page:1, locale:null}, json:{ok:true}, throwHttpErrors:false})
 if (posted.status !== 503 || await posted.text() !== "busy") throw new Error("Missing POST response")
 try { await api(url+"error",{retry:0}); throw new Error("Missing HTTP error") }
 catch (e) {
   if (!isHTTPError(e) || e.response.status !== 503 || e.data?.code !== "busy") throw e
   if ((await e.response.json()).code !== "busy" || e.request.headers.has("x-newsnext-fetch-policy")) throw new Error("Invalid error snapshot")
 }
 try { await api(url+"wait",{timeout:20}); throw new Error("Missing timeout") }
 catch (e) { if (!isTimeoutError(e) || !e.request.url.includes("/wait")) throw e }
 for (const path of ["slow-stream", "slow-error"]) {
   try { await api(url+path,{timeout:30}).text(); throw new Error("Missing stream timeout") }
   catch (e) { if (!isTimeoutError(e) || !e.request.url.includes(path)) throw e }
 }
 const controller = new AbortController()
 const reason = new Error("stop")
 controller.abort(reason)
 try { await api(url+"aborted", {signal:controller.signal}); throw new Error("Sent an aborted request") }
 catch (e) { if (e !== reason) throw e }
 return { items: [] }`
			entry := filepath.Join(dir, "index.js")
			method, prefix := "loadWidget", "export default async function(_, ctx){"
			input := Object{"module": entry, "exportName": "default", "context": Object{}}
			if mode == "source" {
				method, prefix = "load", "export async function run(_, ctx){"
				input = Object{"module": entry, "exportName": "run", "params": Object{}}
			}
			if err := os.WriteFile(entry, []byte(prefix+code+"}"), 0600); err != nil {
				t.Fatal(err)
			}
			var calls []string
			host := Host{Fetch: requestpolicy.Standard(func(r *http.Request) (*http.Response, error) {
				calls = append(calls, r.URL.Path)
				if _, ok := r.Context().Deadline(); !ok || r.Header.Get(policyHeader) != "" || r.Header.Get("X-Default") != "base" {
					t.Errorf("Invalid host request: %v %v", r.URL, r.Header)
				}
				status, body := 503, "busy"
				switch r.URL.Path {
				case "/items":
					if r.URL.RawQuery != "keep=3&locale=zh&x=1&x=2" || r.Header.Get("X-Item") != "one" {
						t.Errorf("Wrong query: %s", r.URL)
					}
					if len(calls) == 2 {
						status, body = 200, `{"value":42}`
					}
				case "/post":
					data, err := io.ReadAll(r.Body)
					r.Body.Close()
					if err != nil || string(data) != `{"ok":true}` || r.Method != "POST" || r.URL.RawQuery != "x=0&page=1" || r.Header.Get("Content-Type") != "application/json" {
						t.Errorf("Wrong POST: %s %s %v %s %v", r.Method, r.URL, r.Header, data, err)
					}
				case "/error":
					body = `{"code":"busy"}`
				case "/slow-stream", "/slow-error":
					if r.URL.Path == "/slow-stream" {
						status = 200
					}
					reader, writer := io.Pipe()
					t.Cleanup(func() { writer.Close() })
					return &http.Response{StatusCode: status, Header: http.Header{"Retry-After": {"0"}}, Body: reader, Request: r}, nil
				case "/wait":
					<-r.Context().Done()
					return nil, r.Context().Err()
				}
				return &http.Response{StatusCode: status, Header: http.Header{"Retry-After": {"0"}, "Content-Type": {"application/problem+json"}}, Body: io.NopCloser(strings.NewReader(body)), Request: r}, nil
			})}
			ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
			defer cancel()
			_, err := engine.Run(ctx, method, input, dir, host)
			if err != nil || strings.Join(calls, ",") != "/items,/items,/post,/error,/wait,/slow-stream,/slow-error,/slow-error" {
				t.Fatalf("Unexpected script requests %v: %v", calls, err)
			}
		})
	}
}
