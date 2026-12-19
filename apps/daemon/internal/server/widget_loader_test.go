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

func TestWidgetLoaderPlanReuse(t *testing.T) {
	app, directory := widgetTestServer(t, Object{
		"title": "Quote", "network": []any{Object{"host": "price.test"}},
		"loader": Object{"type": "json", "url": "https://price.test/gold", "fields": Object{"price": "value"}},
	})
	manifest, err := app.widgets.manifest(directory)
	if err != nil {
		t.Fatal(err)
	}
	lookup := func(dir string, definition Object) *Source {
		t.Helper()
		source, err := app.widgets.widgetSource(t.Context(), dir, definition)
		if err != nil {
			t.Fatal(err)
		}
		return source
	}
	first := lookup(directory, manifest)
	if err := app.widgets.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	if lookup(directory, clone(manifest)) != first {
		t.Fatal("Unchanged loader was recompiled")
	}
	if lookup(filepath.Join(t.TempDir(), "example"), manifest) == first {
		t.Fatal("Loader crossed Widget directories")
	}
	object(array(manifest["network"])[0])["host"] = "other.test"
	if lookup(directory, manifest) == first || object(array(first.Feeds["widget-example:data"].descriptor["network"])[0])["host"] != "price.test" {
		t.Fatal("A permission change reused or mutated a compiled loader")
	}
	if err := app.widgets.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	if app.widgets.loaders["example"] != nil {
		t.Fatal("Catalog refresh retained a stale loader")
	}
}

func TestWidgetLoaderRechecksRequestModule(t *testing.T) {
	app, directory := widgetTestServer(t, dataWidget(Object{}))
	path := filepath.Join(directory, "request.js")
	if err := writePrivateBytes(path, []byte("export function request() {}")); err != nil {
		t.Fatal(err)
	}
	manifest := Object{"loader": Object{"type": "json", "request": "./request.js#request", "fields": Object{"price": "value"}}}
	if err := app.widgets.validateLoader(directory, manifest); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := app.widgets.validateLoader(directory, manifest); err == nil {
		t.Fatal("Missing request callback was accepted from cache")
	}
}

func TestWidgetSourceLoaders(t *testing.T) {
	for _, tc := range []struct {
		name     string
		loader   Object
		response string
		want     Object
	}{
		{"custom", Object{"type": "custom", "load": "./loader.ts#quote"}, "", Object{"quote": Object{"items": []any{1, 2}, "url": "https://price.test/gold", "amount": 7, "event": "manual", "sdk": true}}},
		{"json", Object{"type": "json", "url": "/gold", "fields": Object{"price": "value"}}, `{"value":12}`, Object{"price": 12}},
		{"html", Object{"type": "html", "url": "/gold", "fields": Object{"price": "b"}}, "<b>12</b>", Object{"price": "12"}},
		{"rows", Object{"type": "json", "url": "/gold", "items": "quotes", "fields": Object{"price": "value"}}, `{"quotes":[{"value":12}]}`, Object{"items": []any{Object{"price": 12}}}},
		{"request", Object{"type": "json", "request": "./loader.ts#request", "fields": Object{"price": "value"}}, `{"value":12}`, Object{"price": 12}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app, directory := widgetTestServer(t, dataWidget(Object{}))
			resources, err := filepath.Abs("../../dist")
			if err != nil {
				t.Fatal(err)
			}
			app.engine = script.New(resources)
			t.Cleanup(app.engine.Close)
			app.httpClient = &http.Client{Transport: requestRoundTripper(func(r *http.Request) (*http.Response, error) {
				if r.URL.String() != "https://price.test/gold" {
					t.Errorf("Unexpected URL: %s", r.URL)
				}
				if tc.name == "request" && r.Header.Get("X-Example") != "yes" {
					t.Error("Request callback did not run")
				}
				return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(tc.response)), Request: r}, nil
			})}
			manifest := Object{
				"title":   "Quote",
				"baseUrl": "https://price.test",
				"network": []any{Object{"host": "price.test"}},
				"params":  Object{"amount": Object{"title": "Amount", "type": "number", "default": 1}},
				"loader":  tc.loader,
				"view":    Object{"entry": "./index.html", "width": 3, "height": 1},
			}
			if err := writePrivate(filepath.Join(directory, "widget.json"), manifest); err != nil {
				t.Fatal(err)
			}
			if err := writePrivateBytes(filepath.Join(directory, "index.html"), []byte("<p>Quote</p>")); err != nil {
				t.Fatal(err)
			}
			if err := writePrivateBytes(filepath.Join(directory, "loader.ts"), []byte(`
 export async function quote({amount}: {amount:number},ctx) {
 return {quote:{items:[1,2],url:ctx.resolveUrl("/gold"),amount,event:ctx.event.name,sdk:(await ctx.client.history.datasets()).length===0}}
 }
 export function request(params,{fetch,resolveUrl}){return fetch(resolveUrl("/gold"),{headers:{"X-Example":"yes"}})}
 `)); err != nil {
				t.Fatal(err)
			}
			if err := app.widgets.Refresh(t.Context()); err != nil {
				t.Fatal(err)
			}
			if entries := app.widgets.Entries(); len(entries) != 1 || number(entries[0]["width"]) != 3 || entries[0]["url"] != "/widgets/example/index.html" {
				t.Fatalf("catalog: %v %v", entries, app.widgets.List())
			}
			if list := app.widgets.List(); len(list) != 1 || list[0]["valid"] != true {
				t.Fatal(list)
			}
			for _, snapshot := range []bool{false, true} {
				result, err := app.widgets.execute(t.Context(), "example", nil, Object{"amount": "7"}, snapshot, "manual")
				if err != nil {
					t.Fatal(err)
				}
				if canonical(object(result)["data"]) != canonical(tc.want) {
					t.Fatalf("Unexpected result: %s", raw(result))
				}
			}
		})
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
	if _, err := app.widgets.execute(t.Context(), "example", nil, Object{}, false, "manual"); err == nil || !strings.Contains(err.Error(), "network rule") {
		t.Fatalf("Expected network policy error, got %v", err)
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
	manifest := Object{"title": "Values", "loader": Object{"type": "custom", "load": "./values.mjs#load"}}
	for _, value := range []any{nil, false, 42, []any{"x", 1}, Object{"items": []any{Object{"title": "Entry", "url": "https://example.org"}}}} {
		if err := writePrivateBytes(filepath.Join(dir, "values.mjs"), []byte("export const load=()=>("+string(raw(value))+")")); err != nil {
			t.Fatal(err)
		}
		if object(value)["items"] != nil {
			manifest["view"] = Object{"preset": "live-card"}
		}
		if err := writePrivate(filepath.Join(dir, "widget.json"), manifest); err != nil {
			t.Fatal(err)
		}
		for _, snapshot := range []bool{false, true} {
			result, err := app.widgets.execute(t.Context(), "example", nil, Object{}, snapshot, "manual")
			data, ok := object(result)["data"]
			if err != nil || !ok || canonical(data) != canonical(value) {
				t.Fatalf("raw result for %v (snapshot=%v): %v %v", value, snapshot, result, err)
			}
			if _, exists := object(result)["queries"]; exists {
				t.Fatal("duplicate Widget payload")
			}
		}
	}
}
