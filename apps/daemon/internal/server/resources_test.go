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
	if err := os.WriteFile(filepath.Join(web, "widgets", "lit.js"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	app.Config.WebDirectory = web
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	checkPage := func() {
		t.Helper()
		if !strings.HasPrefix(app.URL(), "http://localhost:") || app.web.settings()["localAddress"] != app.URL() {
			t.Fatalf("unexpected local Web address: %s", app.URL())
		}
		for _, path := range []string{"/", "/index.html", "/board/main", "/widget-preview/demo-midi", "/widget-preview/demo-midi/"} {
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
		response, err := client.Get(app.URL() + "/widgets/lit.js")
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

func TestWidgetElementFilesAndRevision(t *testing.T) {
	app := browserTestApp(t)
	web := t.TempDir()
	app.Config.WebDirectory = web
	dir := filepath.Join(app.Config.Widgets, "sample")
	write := func(path, body string) {
		t.Helper()
		if err := writePrivateBytes(path, []byte(body)); err != nil {
			t.Fatal(err)
		}
	}
	write(filepath.Join(web, "widgets", "element.html"), "<html><head></head><body><newsnext-widget></newsnext-widget></body></html>")
	write(filepath.Join(web, "widgets", "lit.js"), "export class WidgetElement {}")
	for _, resource := range []string{"state.js", "ui.js", "word-cloud.js", "line-chart.js", "newsnext.d.ts"} {
		write(filepath.Join(web, "widgets", resource), "shared")
	}
	write(filepath.Join(dir, "index.html"), "private")
	write(filepath.Join(dir, "data.js"), "private")
	write(filepath.Join(dir, "view.js"), "export default class First {}")
	write(filepath.Join(dir, "widget.json"), `{"title":"Sample","view":{"entry":"index.html"}}`)
	if _, err := app.widgets.manifest(dir); err == nil {
		t.Fatal("unexpected local document entry")
	}
	write(filepath.Join(dir, "widget.json"), `{"title":"Sample","view":{"entry":"data.js"}}`)
	if _, err := app.widgets.manifest(dir); err == nil {
		t.Fatal("unexpected public script entry")
	}
	write(filepath.Join(dir, "widget.json"), `{"title":"Sample","view":{"entry":"view.js"},"actions":{"save":"./view.js#save"}}`)
	if _, err := app.widgets.manifest(dir); err == nil || !strings.Contains(err.Error(), "public view files") {
		t.Fatalf("view overlaps private Action: %v", err)
	}
	write(filepath.Join(dir, "assets", "helper.js"), "export {}")
	write(filepath.Join(dir, "widget.json"), `{"title":"Sample","loader":{"type":"custom","load":"./assets/helper.js#load"},"view":{"entry":"view.js"}}`)
	if _, err := app.widgets.manifest(dir); err == nil || !strings.Contains(err.Error(), "public view files") {
		t.Fatalf("loader overlaps public assets: %v", err)
	}
	write(filepath.Join(dir, "widget.json"), `{"title":"Sample","view":{"entry":"view.js"}}`)
	read := func() Object {
		t.Helper()
		if err := app.widgets.Refresh(t.Context()); err != nil {
			t.Fatal(err)
		}
		for _, item := range app.widgets.Entries() {
			if item["id"] == "sample" {
				return item
			}
		}
		t.Fatal("module view was not registered")
		return nil
	}
	before := read()
	if before["url"] != "/widgets/sample/index.html" {
		t.Fatal(before["url"])
	}
	for path, expected := range map[string]string{
		"ui.js": "shared", "state.js": "shared", "word-cloud.js": "shared", "line-chart.js": "shared", "newsnext.d.ts": "shared",
		"sample/index.html": "<newsnext-widget>", "sample/view.js": "class First", "lit.js": "WidgetElement",
		"sample/assets/helper.js": "export {}", "sample/data.js": "", "sample/widget.json": "", "newsnext.js": "",
	} {
		response, err := http.Get(app.URL() + "/widgets/" + path)
		if err != nil {
			t.Fatal(err)
		}
		body, err := io.ReadAll(response.Body)
		response.Body.Close()
		if err != nil {
			t.Fatal(err)
		}
		if expected == "" {
			if response.StatusCode != http.StatusNotFound {
				t.Fatalf("exposed %s", path)
			}
			continue
		}
		if response.StatusCode != http.StatusOK || !strings.Contains(string(body), expected) || !strings.Contains(response.Header.Get("Content-Security-Policy"), "connect-src 'none'") {
			t.Fatalf("unexpected response for %s: %s", path, body)
		}
		if strings.HasSuffix(path, ".js") && !strings.HasPrefix(response.Header.Get("Content-Type"), "text/javascript") {
			t.Fatal(response.Header)
		}
	}
	write(filepath.Join(dir, "assets", "helper.js"), "export const answer = 42")
	asset := read()
	if before["viewRevision"] == asset["viewRevision"] || before["dataRevision"] != asset["dataRevision"] {
		t.Fatal("helper edits must invalidate only the document")
	}
	before = asset
	write(filepath.Join(dir, "view.js"), "export default class Second {}")
	after := read()
	if before["viewRevision"] == after["viewRevision"] || before["dataRevision"] != after["dataRevision"] {
		t.Fatal("view changes must invalidate only the document")
	}
}

func TestWidgetPreviewURLRequiresWebAccessAndAView(t *testing.T) {
	app := browserTestApp(t)
	preview := func(id string) (any, error) {
		return app.dispatch(t.Context(), "widgets.preview", Object{"widgetId": id})
	}
	if _, err := preview("../private"); err == nil {
		t.Fatal("expected invalid id to fail")
	}
	dir := filepath.Join(app.Config.Widgets, "preview-test")
	write := func(name, body string) {
		t.Helper()
		if err := writePrivateBytes(filepath.Join(dir, name), []byte(body)); err != nil {
			t.Fatal(err)
		}
	}
	write("data.js", "export function load() { throw new Error('should not execute') }")
	write("widget.json", `{"title":"Data","loader":{"type":"custom","load":"./data.js#load"}}`)
	if _, err := preview("preview-test"); err == nil || !strings.Contains(err.Error(), "no view") {
		t.Fatalf("data only: %v", err)
	}
	write("widget.json", `{"title":"Feed","loader":{"type":"custom","load":"./data.js#load"},"view":{"preset":"live-card"}}`)
	result, err := preview("preview-test")
	if err != nil || object(result)["url"] != app.URL()+"/widget-preview/preview-test" {
		t.Fatalf("preview = %v, %v", result, err)
	}
	for _, path := range []string{"/widget-preview/", "/widget-preview/preview-test/view.js", "/widget-preview/invalid.id"} {
		response, err := http.Get(app.URL() + path)
		if err != nil {
			t.Fatal(err)
		}
		response.Body.Close()
		if response.StatusCode != http.StatusNotFound {
			t.Fatalf("%s returned %d", path, response.StatusCode)
		}
	}
	app.web.mu.Lock()
	app.web.enabled = false
	app.web.mu.Unlock()
	response, err := http.Get(app.URL() + "/widget-preview/preview-test")
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != http.StatusForbidden {
		t.Fatalf("preview served with Web access disabled: %d", response.StatusCode)
	}
	if _, err := preview("preview-test"); err == nil || !strings.Contains(err.Error(), "Web access") {
		t.Fatalf("web disabled: %v", err)
	}
}
