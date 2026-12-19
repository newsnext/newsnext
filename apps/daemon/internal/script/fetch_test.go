package script

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/MoeForge/moego/json"
)

type observedBody struct {
	io.Reader
	closed bool
}

func (b *observedBody) Close() error { b.closed = true; return nil }

func TestFetchHostBoundary(t *testing.T) {
	for _, mode := range []string{"success", "status", "missing-response", "missing-body", "login-error"} {
		t.Run(mode, func(t *testing.T) {
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			request, _ := http.NewRequestWithContext(ctx, "GET", "https://example.test/feed", nil)
			request.Header.Set("X-NewsNext-Transport", "extension.fetch")
			body := &observedBody{Reader: strings.NewReader("<rss/>")}
			host := Host{Fetch: func(forwarded *http.Request) (*http.Response, error) {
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
			}}
			response, err := (scriptFetchTransport{host: host}).RoundTrip(request)
			wantError := mode == "missing-response"
			if (err != nil) != wantError {
				t.Fatalf("Unexpected fetch error: %v", err)
			}
			if response != nil {
				defer response.Body.Close()
			}
			if mode == "success" || mode == "status" {
				if response.Body != body || body.closed || response.Header.Get("Content-Encoding") != "gzip" || response.Header.Get("Content-Length") != "99" {
					t.Fatal("Transport must leave the original body and headers to the consumer")
				}
				data, err := io.ReadAll(response.Body)
				if err != nil || string(data) != "<rss/>" {
					t.Fatal(err, string(data))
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
