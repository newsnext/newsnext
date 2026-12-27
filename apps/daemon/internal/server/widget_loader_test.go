package server

import (
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"newsnext/server/internal/script"
)

func TestWidgetLookupUsesOnlyInstalledDirectories(t *testing.T) {
	app, dir := widgetTestServer(t, dataWidget(Object{}))
	if app.widgets.directory("example") != dir {
		t.Fatal("Missing installed Widget")
	}
	if err := os.Mkdir(filepath.Join(app.Config.Widgets, "node_modules"), 0700); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"node_modules", "..", "example/../example", "missing"} {
		if _, err := app.widgets.Validate(id); err == nil {
			t.Fatalf("Unexpected Widget %q", id)
		}
	}
	if err := os.Symlink(dir, filepath.Join(app.Config.Widgets, "alias")); err == nil {
		if _, err := app.widgets.Validate("alias"); err == nil {
			t.Fatal("Followed Widget directory symlink")
		}
	}
	if entries := app.widgets.List(); len(entries) != 1 || entries[0]["id"] != "example" {
		t.Fatal(entries)
	}
}

func TestWidgetLoaderRechecksModule(t *testing.T) {
	app, directory := widgetTestServer(t, dataWidget(Object{}))
	path := filepath.Join(directory, "load.js")
	if err := writePrivateBytes(path, []byte("export function load() {}")); err != nil {
		t.Fatal(err)
	}
	manifest := Object{"loader": Object{"type": "custom", "load": "./load.js#load"}}
	if err := app.widgets.validateLoader(directory, manifest); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := app.widgets.validateLoader(directory, manifest); err == nil {
		t.Fatal("Missing load callback was accepted from cache")
	}
}

func TestWidgetNetworkRequiresMatchingRule(t *testing.T) {
	app, directory := widgetTestServer(t, dataWidget(Object{}))
	resources, err := filepath.Abs("../../dist")
	if err != nil {
		t.Fatal(err)
	}
	app.engine = script.New(resources)
	t.Cleanup(app.engine.Close)
	app.httpClient = &http.Client{Transport: requestRoundTripper(func(*http.Request) (*http.Response, error) {
		t.Error("Undeclared request reached the transport")
		return nil, io.EOF
	})}
	if err := writePrivateBytes(filepath.Join(directory, "load.js"), []byte(`export const quote=(_,ctx)=>ctx.fetch("https://price.test/gold",{retry:0}).json()`)); err != nil {
		t.Fatal(err)
	}
	manifest := Object{"title": "Quote", "loader": Object{"type": "custom", "load": "./load.js#quote"}}
	if err := writePrivate(filepath.Join(directory, "widget.json"), manifest); err != nil {
		t.Fatal(err)
	}
	if _, err := app.widgets.execute(t.Context(), widgetDataRequest{widgetID: "example"}); err == nil || !strings.Contains(err.Error(), "network rule") {
		t.Fatalf("Expected network policy error, got %v", err)
	}
}

func TestWidgetRejectsRefreshAcrossBlockRuleChange(t *testing.T) {
	app, dir := widgetTestServer(t, dataWidget(Object{}))
	app.workspace = workspaceTestServer(t).workspace
	resources, err := filepath.Abs("../../dist")
	if err != nil {
		t.Fatal(err)
	}
	app.engine = script.New(resources)
	t.Cleanup(app.engine.Close)
	manifest := Object{"title": "Example", "network": []any{Object{"host": "example.org"}},
		"loader": Object{"type": "custom", "load": "./load.js#load"}}
	if err := writePrivate(filepath.Join(dir, "widget.json"), manifest); err != nil {
		t.Fatal(err)
	}
	if err := writePrivateBytes(filepath.Join(dir, "load.js"), []byte(`export const load=(_,ctx)=>ctx.fetch("https://example.org/data",{retry:0}).json()`)); err != nil {
		t.Fatal(err)
	}
	app.httpClient = &http.Client{Transport: requestRoundTripper(func(r *http.Request) (*http.Response, error) {
		rules := []any{Object{"scope": "all", "text": "blocked", "field": "title"}}
		if _, err := app.patchSettings(Object{"general": Object{"blockRules": rules}}); err != nil {
			return nil, err
		}
		return testHTTPResponse(r.URL.String(), 200, []byte(`{"items":[{"title":"Blocked","url":"https://example.org"}]}`)), nil
	})}
	req := widgetDataRequest{widgetID: "example"}
	if value, err := app.widgets.execute(t.Context(), req); err == nil || errorValue(err).Code != "ABORTED" || value != nil {
		t.Fatalf("Returned a result from obsolete rules: %v %v", value, err)
	}
	req.snapshot = true
	if saved, err := app.widgets.execute(t.Context(), req); err != nil || saved != nil {
		t.Fatalf("Saved a result from obsolete rules: %v %v", saved, err)
	}
}

func TestWidgetRawResultsAndPresets(t *testing.T) {
	app, dir := widgetTestServer(t, dataWidget(Object{}))
	resources, err := filepath.Abs("../../dist")
	if err != nil {
		t.Fatal(err)
	}
	app.engine = script.New(resources)
	t.Cleanup(app.engine.Close)
	manifest := Object{"title": "Values", "loader": Object{"type": "custom", "load": "./values.js#load"}}
	for _, value := range []any{nil, false, 42, []any{"x", 1}, Object{"items": []any{Object{"title": "Entry", "url": "https://example.org"}}}} {
		if err := writePrivateBytes(filepath.Join(dir, "values.js"), []byte("export const load=()=>("+string(raw(value))+")")); err != nil {
			t.Fatal(err)
		}
		want := value
		if items := array(object(value)["items"]); len(items) > 0 {
			manifest["view"] = Object{"preset": "live-card"}
			want = Object{"items": []any{Object{"position": 1, "value": items[0]}}}
		}
		if err := writePrivate(filepath.Join(dir, "widget.json"), manifest); err != nil {
			t.Fatal(err)
		}
		for _, snapshot := range []bool{false, true} {
			result, err := app.widgets.execute(t.Context(), widgetDataRequest{widgetID: "example", snapshot: snapshot})
			data, ok := object(result)["data"]
			if err != nil || !ok || canonical(data) != canonical(want) {
				t.Fatalf("raw result for %v (snapshot=%v): %v %v", value, snapshot, result, err)
			}
			if _, exists := object(result)["queries"]; exists {
				t.Fatal("duplicate Widget payload")
			}
		}
	}
}
