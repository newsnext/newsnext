package server

import (
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/MoeForge/moego/json"
)

func TestWebResultEncoding(t *testing.T) {
	for _, tc := range []struct {
		name, accept string
		size         int
		compress     bool
	}{
		{"large", "br, gzip, deflate", 2048, true},
		{"small", "gzip", 1, false},
		{"no header", "", 2048, false},
		{"disabled", "gzip;q=0, *;q=1", 2048, false},
		{"prefer identity", "identity, gzip;q=0.2", 2048, false},
		{"only gzip", "gzip, identity;q=0", 1, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			response := httptest.NewRecorder()
			response.Header().Set("Vary", "Origin")
			request := httptest.NewRequest(http.MethodPost, "/api/rpc", nil)
			request.Header.Set("Accept-Encoding", tc.accept)
			encoding, ok := negotiateWebResult(response, request)
			frame := Object{"result": strings.Repeat("News & 消息\n", tc.size)}
			if !ok {
				t.Fatal("request rejected")
			}
			if err := encoding.write(response, frame); err != nil {
				t.Fatal(err)
			}
			header := response.Result().Header
			if response.Code != 200 || header.Get("Cache-Control") != "no-store" || header.Get("Content-Type") != "application/json" ||
				!slices.Equal(header.Values("Vary"), []string{"Origin", "Accept-Encoding"}) || (header.Get("Content-Encoding") == "gzip") != tc.compress {
				t.Fatalf("unexpected headers: %v", header)
			}
			var reader io.Reader = response.Body
			if tc.compress {
				if tc.size > 1 && response.Body.Len() >= len(raw(frame)) {
					t.Fatal("large fixture did not shrink")
				}
				compressed, err := gzip.NewReader(reader)
				if err != nil {
					t.Fatal(err)
				}
				defer compressed.Close()
				reader = compressed
			}
			body, err := io.ReadAll(reader)
			var decoded Object
			if err != nil || json.Unmarshal(body, &decoded) != nil || decoded["result"] != frame["result"] {
				t.Fatal("invalid response", err)
			}
		})
	}
}

func TestWebResultRejectsUnsupportedEncodingBeforeDispatch(t *testing.T) {
	w := &webServer{enabled: true, port: 7332}
	for _, path := range []string{"/api/rpc", "/api/widget"} {
		request := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:7332"+path, strings.NewReader(`{"method":"app.markItemRead"}`))
		request.Header.Set("Content-Type", "application/json")
		request.Header.Set("X-NewsNext-Client", "web")
		request.Header.Set("Accept-Encoding", "br, identity;q=0")
		response := httptest.NewRecorder()
		w.ServeHTTP(response, request)
		if response.Code != http.StatusNotAcceptable {
			t.Fatalf("%s: unsupported encoding returned %d", path, response.Code)
		}
	}
}
