package script

import (
	"context"
	"errors"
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

func TestRSSFetchHostBoundary(t *testing.T) {
	for _, mode := range []string{"parsed", "status", "unavailable", "parse-error", "oversized", "missing-response", "missing-body", "login-error"} {
		t.Run(mode, func(t *testing.T) {
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			request, _ := http.NewRequestWithContext(ctx, "GET", "https://example.test/feed", nil)
			request.Header.Set("X-NewsNext-Transport", "extension.background")
			request.Header.Set("X-NewsNext-Format", "rss")
			body := &observedBody{Reader: strings.NewReader("<rss/>")}
			if mode == "oversized" {
				body.Reader = io.LimitReader(infiniteBytes{}, (16<<20)+1)
			}
			calls := 0
			host := Host{Fetch: func(forwarded *http.Request) (*http.Response, error) {
				if forwarded.Context() != ctx || forwarded.Header.Get("X-NewsNext-Transport") != "" || forwarded.Header.Get("X-NewsNext-Format") != "" {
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
			}, RSS: func(parserContext context.Context, data []byte) (any, error) {
				calls++
				if parserContext != ctx {
					t.Fatal("RSS parser lost cancellation context")
				}
				if mode == "parse-error" {
					return nil, errors.New("invalid feed")
				}
				return Object{"text": string(data)}, nil
			}}
			if mode == "unavailable" {
				host.RSS = nil
			}
			response, err := (scriptFetchTransport{host: host}).RoundTrip(request)
			wantError := mode == "unavailable" || mode == "parse-error" || mode == "oversized" || mode == "missing-response"
			if (err != nil) != wantError {
				t.Fatalf("Unexpected fetch error: %v", err)
			}
			if response != nil {
				defer response.Body.Close()
			}
			if mode == "parsed" || mode == "missing-body" {
				if response.Header.Get("Content-Encoding") != "" || response.Header.Get("Content-Length") != "" || response.Header.Get("Content-Type") != "application/json" {
					t.Fatal("Transformed RSS retained stale headers")
				}
				encoded, _ := io.ReadAll(response.Body)
				var value Object
				if err := json.Unmarshal(encoded, &value); err != nil || int64(len(encoded)) != response.ContentLength {
					t.Fatalf("Invalid RSS response: %s", encoded)
				}
				if calls != 1 {
					t.Fatalf("RSS parser calls: %d", calls)
				}
			}
			if mode == "status" && calls != 0 {
				t.Fatal("Non-success response entered RSS parser")
			}
			if mode == "login-error" {
				var failure Error
				if err := json.Unmarshal([]byte(response.Header.Get("X-Newsnext-Error")), &failure); err != nil || failure.Code != "FEED_LOGIN_REQUIRED" || failure.LoginURL == "" {
					t.Fatal("Structured fetch error lost")
				}
			}
			if mode != "status" && mode != "missing-response" && mode != "missing-body" && !body.closed {
				t.Fatal("RSS response body was not closed")
			}
		})
	}
}

type infiniteBytes struct{}

func (infiniteBytes) Read(data []byte) (int, error) {
	for index := range data {
		data[index] = 'x'
	}
	return len(data), nil
}
