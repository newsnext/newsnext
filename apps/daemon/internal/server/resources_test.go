package server

import (
	"context"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestWidgetHTMLIncludesThemeBridge(t *testing.T) {
	for _, head := range []string{"", `<link rel="stylesheet" href="/widgets/newsnext.css">`} {
		body, err := rewriteWidgetHTML([]byte("<html><head>" + head + "</head><body></body></html>"))
		if err != nil {
			t.Fatal(err)
		}
		if strings.Count(string(body), `/widgets/newsnext.css`) != 1 || strings.Count(string(body), `<script src="/widgets/theme.js"></script>`) != 1 {
			t.Fatalf("missing or duplicate Widget resources: %s", body)
		}
	}
}

func TestBuiltWebSurvivesPortChange(t *testing.T) {
	app := browserTestApp(t)
	web := t.TempDir()
	page := `<html><body><div id="root"></div></body></html>`
	if err := os.WriteFile(filepath.Join(web, "index.html"), []byte(page), 0600); err != nil {
		t.Fatal(err)
	}
	app.Config.WebDirectory = web
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	checkPage := func() {
		t.Helper()
		for _, path := range []string{"/", "/index.html", "/board/main"} {
			response, err := client.Get(app.URL() + path)
			if err != nil {
				t.Fatal(err)
			}
			body, err := io.ReadAll(response.Body)
			response.Body.Close()
			if err != nil || response.StatusCode != http.StatusOK || string(body) != page || response.Header.Get("Location") != "" {
				t.Fatalf("built page not served at %s%s: %d %s, %v", app.URL(), path, response.StatusCode, body, err)
			}
			if response.Header.Get("Cache-Control") != "no-store" {
				t.Fatal("entry page must revalidate after a build")
			}
		}
	}
	checkPage()
	previous := app.URL()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := listener.Addr().(*net.TCPAddr).Port
	listener.Close()
	if _, err := app.Call(context.Background(), "app.updateWebAccess", Object{"port": port, "lanAccess": false}); err != nil {
		t.Fatal(err)
	}
	if app.URL() == previous {
		t.Fatal("Web port did not change")
	}
	checkPage()
}
