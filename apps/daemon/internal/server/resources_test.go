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

func TestRadarWebEntry(t *testing.T) {
	app := browserTestApp(t)
	web := t.TempDir()
	for _, name := range []string{"index.html", "radar.html"} {
		if err := os.WriteFile(filepath.Join(web, name), []byte(name), 0600); err != nil {
			t.Fatal(err)
		}
	}
	app.Config.WebDirectory = web
	for path, want := range map[string]string{"/": "index.html", "/board/main?add_feed=x": "index.html", "/radar.html": "radar.html", "/?add_feed=https%3A%2F%2Fexample.test": "index.html"} {
		res, err := http.Get(app.URL() + path)
		if err != nil {
			t.Fatal(err)
		}
		data, err := io.ReadAll(res.Body)
		res.Body.Close()
		if err != nil || string(data) != want {
			t.Fatalf("%s returned %s, %v", path, data, err)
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
	if err := os.Mkdir(filepath.Join(web, "widgets"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(web, "widgets", "newsnext.js"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	app.Config.WebDirectory = web
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	checkPage := func() {
		t.Helper()
		if !strings.HasPrefix(app.URL(), "http://localhost:") || app.web.settings()["localAddress"] != app.URL() {
			t.Fatalf("unexpected local Web address: %s", app.URL())
		}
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
			socket := "ws://" + strings.TrimPrefix(app.URL(), "http://") + "/api/live"
			if policy := response.Header.Get("Content-Security-Policy"); !strings.Contains(policy, "connect-src 'self' "+socket+";") {
				t.Fatalf("incorrect LiveCard socket origin on %s: %s", path, policy)
			}
		}
		response, err := client.Get(app.URL() + "/widgets/newsnext.js")
		if err != nil {
			t.Fatal(err)
		}
		response.Body.Close()
		if policy := response.Header.Get("Content-Security-Policy"); response.StatusCode != http.StatusOK || !strings.Contains(policy, "connect-src 'none'") || strings.Contains(policy, "ws:") {
			t.Fatal("Widget must remain isolated from the LiveCard socket", policy)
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
