package server

import (
	"encoding/json"
	"net/http/httptest"
	"testing"
)

func TestWebBootstrapReportsOwningAppIdentity(t *testing.T) {
	if err := initializeContracts(); err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		production bool
		scheme     string
	}{{false, "newsnext-dev"}, {true, "newsnext"}} {
		app := &Server{Config: Config{Options: Options{Production: test.production}}}
		web, err := newWebServer(app)
		if err != nil {
			t.Fatal(err)
		}
		response := httptest.NewRecorder()
		if err = web.api(response, httptest.NewRequest("GET", "http://127.0.0.1/api/auth", nil), "http://127.0.0.1"); err != nil {
			t.Fatal(err)
		}
		var body struct {
			Scheme string `json:"deepLinkScheme"`
		}
		if json.Unmarshal(response.Body.Bytes(), &body) != nil || body.Scheme != test.scheme {
			t.Fatalf("Web bootstrap selected the wrong App: %s", response.Body.String())
		}
	}
}
