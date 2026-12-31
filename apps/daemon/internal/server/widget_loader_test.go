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

func TestWidgetCatalogValidatesParametersBeforePublication(t *testing.T) {
	manifest := dataWidget(Object{})
	manifest["view"] = Object{"preset": "live-card", "type": "ranking"}
	manifest["params"] = Object{
		"cards": Object{"title": "Cards", "type": "liveCards", "default": Object{"type": "board"}},
		"limit": Object{"title": "Limit", "type": "number", "default": 5, "min": 1, "max": 10},
		"topic": Object{"title": "Topic", "type": "text", "default": "  news  ", "validate": Object{"regex": "^[a-z]+$"}},
	}
	app, dir := widgetTestServer(t, manifest)
	entries, err := app.dispatch(t.Context(), "widget.list", Object{})
	catalog, ok := entries.([]Object)
	if err != nil || !ok || len(catalog) != 1 {
		t.Fatal(entries, err)
	}
	if err := validateOutput("widget.list", jsonValueForSchema(entries)); err != nil {
		t.Fatal(err)
	}
	entry := catalog[0]
	if topic := object(object(entry["params"])["topic"]); topic["default"] != "news" {
		t.Fatalf("Catalog exposed an unnormalized default: %s", raw(topic))
	}
	_, defaults, err := resolveWidgetInputs(t.Context(), entry, nil, nil, nil)
	if err != nil || defaults["topic"] != "news" {
		t.Fatal(defaults, err)
	}
	_, explicit, err := resolveWidgetInputs(t.Context(), entry, Object{"topic": " news ", "limit": "05"}, nil, nil)
	if err != nil || canonical(defaults) != canonical(explicit) {
		t.Fatalf("Explicit inputs diverged from the defaults: %v %v %v", defaults, explicit, err)
	}
	if _, _, err := resolveWidgetInputs(t.Context(), entry, Object{"topic": "123"}, nil, nil); err == nil {
		t.Fatal("An invalid override bypassed the definition's constraints")
	}
	for _, param := range []Object{
		{"type": "number", "default": 12, "max": 10},
		{"type": "number", "default": 5, "min": 10, "max": 1},
		{"type": "text", "default": "a", "validate": Object{"regex": "^(a+)+$"}},
		{"type": "text", "default": "a", "required": "yes"},
		{"type": "select", "default": "a", "values": []any{
			Object{"label": "First", "value": "a"}, Object{"label": "Second", "value": "a"},
		}},
	} {
		param["title"] = "Invalid"
		manifest["params"] = Object{"field": param}
		if err := writePrivate(filepath.Join(dir, "widget.json"), manifest); err != nil {
			t.Fatal(err)
		}
		if err := app.widgets.Refresh(t.Context()); err != nil {
			t.Fatal(err)
		}
		if len(app.widgets.Entries()) != 0 {
			t.Fatalf("Invalid Widget published: %s", raw(param))
		}
		if diagnostics, err := app.widgets.Validate("example"); err != nil || len(diagnostics) != 1 || diagnostics[0]["valid"] != false {
			t.Fatalf("Missing Widget diagnostics: %s %v", raw(diagnostics), err)
		}
	}
}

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

func TestWidgetModuleChangeDuringExecution(t *testing.T) {
	ctx := t.Context()
	app, dir := widgetTestServer(t, dataWidget(Object{}))
	app.workspace = workspaceTestServer(t).workspace
	resources, err := filepath.Abs("../../dist")
	if err != nil {
		t.Fatal(err)
	}
	app.engine = script.New(resources)
	t.Cleanup(app.engine.Close)
	manifest := Object{"title": "Example", "network": []any{Object{"host": "example.org"}},
		"view": Object{"entry": "view.js"}, "actions": Object{"save": "./load.js#save"},
		"loader": Object{"type": "custom", "load": "./load.js#load"}}
	if err := writePrivate(filepath.Join(dir, "widget.json"), manifest); err != nil {
		t.Fatal(err)
	}
	module := filepath.Join(dir, "load.js")
	if err := writePrivateBytes(filepath.Join(dir, "view.js"), nil); err != nil {
		t.Fatal(err)
	}
	if err := writePrivateBytes(module, []byte(`export const load = () => "saved"`)); err != nil {
		t.Fatal(err)
	}
	if err := app.widgets.Refresh(ctx); err != nil || len(app.widgets.Entries()) != 1 {
		t.Fatal("Missing Widget", err)
	}
	request := widgetDataRequest{widgetID: "example"}
	if _, err := app.widgets.execute(ctx, request); err != nil {
		t.Fatal(err)
	}
	created, err := app.workspace.Mutate(ctx, func(state *State) (any, error) {
		return mutateData(&state.Data, "liveWidget.create", Object{"boardId": state.Data.BoardOrder[0], "widgetId": "example"}, nil)
	})
	if err != nil {
		t.Fatal(err)
	}
	instance := text(object(created)["id"])
	body := `export const load = (_,ctx) => ctx.fetch("https://example.org/data",{retry:0}).json()
export async function save(_,ctx) { await ctx.storage.set("note","changed"); return load(null,ctx) }`
	if err := writePrivateBytes(module, []byte(body)); err != nil {
		t.Fatal(err)
	}
	app.httpClient = &http.Client{Transport: requestRoundTripper(func(r *http.Request) (*http.Response, error) {
		body += "\n"
		if err := writePrivateBytes(module, []byte(body)); err != nil {
			return nil, err
		}
		return testHTTPResponse(r.URL.String(), 200, []byte(`"changed"`)), nil
	})}
	if value, err := app.widgets.execute(ctx, request); err == nil || errorValue(err).Code != "ABORTED" || value != nil {
		t.Fatalf("Returned a result from a replaced loader: %v %v", value, err)
	}
	request.snapshot = true
	if saved, err := app.widgets.execute(ctx, request); err != nil || object(saved)["data"] != "saved" {
		t.Fatalf("Replaced the last good snapshot: %v %v", saved, err)
	}
	call := Object{"widgetId": "example", "liveWidgetId": instance, "method": "instance.execute", "name": "save"}
	if value, err := app.widgetInstanceCall(ctx, call); err == nil || errorValue(err).Code != "ABORTED" || value != nil {
		t.Fatalf("Returned a result from a replaced Action: %v %v", value, err)
	}
	if _, values, _, err := app.workspace.widgetValues(instance, "example"); err != nil || len(values) != 0 {
		t.Fatalf("Replaced Action wrote instance storage: %v %v", values, err)
	}
}

func TestWidgetDebugCacheIsolation(t *testing.T) {
	app := browserTestApp(t)
	draft := filepath.Join(t.TempDir(), "notes")
	for _, dir := range []string{filepath.Join(app.Config.Widgets, "notes"), draft} {
		if err := writePrivate(filepath.Join(dir, "widget.json"), Object{"title": "Test", "loader": Object{"type": "custom", "load": "./data.js#load"}}); err != nil {
			t.Fatal(err)
		}
		if err := writePrivateBytes(filepath.Join(dir, "data.js"), []byte(`export async function load(_, {client}) {
            const cache = await client.cache.getMany({namespace:"example", keys:["count"]})
            const count = (cache.count?.value ?? 0) + 1
            await client.cache.putMany({namespace:"example", entries:[{key:"count", value:count}]})
            return count
        }`)); err != nil {
			t.Fatal(err)
		}
	}
	check := func(method, id string, count float64) {
		t.Helper()
		result, err := app.dispatch(t.Context(), method, Object{"widgetId": id})
		if err != nil || number(object(result)["data"]) != count {
			t.Fatalf("Unexpected counter for %s in %s: %v %v", method, id, result, err)
		}
	}
	check("widget.load", "notes", 1)
	check("widget.debug", draft, 1)
	check("widget.debug", "notes", 1)
	check("widget.load", "notes", 2)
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
			want = Object{"items": []any{Object{"position": 1, "value": Object{"title": []any{"Entry"}, "url": "https://example.org"}}}}
		}
		if err := writePrivate(filepath.Join(dir, "widget.json"), manifest); err != nil {
			t.Fatal(err)
		}
		debug, err := app.dispatch(t.Context(), "widget.debug", Object{"widgetId": "example"})
		if err != nil || canonical(object(debug)["data"]) != canonical(value) {
			t.Fatalf("Debug should return the original loader data: %v %v", debug, err)
		}
		if err := validateOutput("widget.debug", jsonValue(debug)); err != nil {
			t.Fatal(err)
		}
		for _, snapshot := range []bool{false, true} {
			result, err := app.widgets.execute(t.Context(), widgetDataRequest{widgetID: "example", snapshot: snapshot})
			query, prepared := object(result)["liveCardQuery"]
			if prepared != (manifest["view"] != nil) || prepared && query != "" {
				t.Fatalf("Wrong live-card page for %v: %v", value, result)
			}
			data, ok := object(result)["data"]
			if err != nil || !ok || object(result)["refreshed"] != !snapshot || canonical(data) != canonical(want) {
				t.Fatalf("raw result for %v (snapshot=%v): %v %v", value, snapshot, result, err)
			}
			if _, exists := object(result)["queries"]; exists {
				t.Fatal("duplicate Widget payload")
			}
		}
	}
}
