package server

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/MoeForge/moego/json"
)

func TestWebBootstrapReportsOwningAppIdentity(t *testing.T) {
	if err := initializeContracts(); err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		production bool
		scheme     string
	}{{false, "newsnext-dev"}, {true, "newsnext"}} {
		ready := make(chan struct{})
		close(ready)
		app := &Server{Config: Config{Options: Options{Production: test.production}}, ctx: context.Background(), ready: ready}
		web := newWebServer(app)
		web.port = 80
		request := httptest.NewRequest("POST", "http://127.0.0.1/api/rpc", strings.NewReader(`{"method":"app.info"}`))
		request.Header.Set("Content-Type", "application/json")
		request.Header.Set("X-NewsNext-Client", "web")
		response := httptest.NewRecorder()
		web.ServeHTTP(response, request)
		var body struct{ Result Object }
		if response.Code != 200 || json.Unmarshal(response.Body.Bytes(), &body) != nil || len(body.Result) != 1 || body.Result["deepLinkScheme"] != test.scheme {
			t.Fatalf("Unexpected Web bootstrap response: %s", response.Body.String())
		}
	}
}
