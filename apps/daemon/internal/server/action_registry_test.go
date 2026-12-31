package server

import (
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/MoeForge/moego/json"
)

func TestActionRegistry(t *testing.T) {
	app := browserTestApp(t)
	ctx := t.Context()
	write := func(path, content string) {
		t.Helper()
		if err := writePrivateBytes(path, []byte(content)); err != nil {
			t.Fatal(err)
		}
	}
	t.Run("widget view", func(t *testing.T) {
		values, err := app.widgetCall(ctx, Object{"version": 1, "method": "help", "path": "board"})
		if err != nil {
			t.Fatal(err)
		}
		found := false
		for _, method := range values.([]any)[0].([]Object) {
			if method["kind"] != "query" {
				t.Fatal("View advertised a mutation", method)
			}
			found = found || method["name"] == "board.list"
		}
		if !found {
			t.Fatal("Missing board.list")
		}
		for _, name := range []string{"feed.load", "board.create", "feed.debug", "widget.debug", "feed.inspect", "liveWidget.readSnapshot", "liveWidget.load"} {
			_, err := app.widgetCall(ctx, Object{"version": 1, "method": name})
			if err == nil || errorValue(err).Code != "FORBIDDEN" {
				t.Fatalf("View access to %s: %v", name, err)
			}
		}
	})
	t.Run("widget loader", func(t *testing.T) {
		wd := filepath.Join(app.Config.Widgets, "probe")
		write(filepath.Join(wd, "data.js"), `export async function load(_, {client}) {
  if (!await client.help({ path: "feed.load" })) throw new Error("Missing feed.load")
  for (const name of ["board.create", "feed.debug", "widget.debug", "feed.inspect", "feed.cancel", "liveWidget.readSnapshot", "liveWidget.load"]) {
    if (await client.help({ path: name })) throw new Error("Denied Action visible: "+name)
    const [group, method] = name.split(".")
    try { await client[group][method](); throw new Error("Unexpected permission: "+name) }
    catch(e) { if (e.code !== "FORBIDDEN") throw e }
  }
  return {value:42}
}`)
		result, err := app.widgets.loadWidget(ctx, wd, Object{"title": "Probe", "loader": Object{"type": "custom", "load": "./data.js#load"}}, Object{}, Object{"widgetId": "probe"}, app.browsers.Capture(""), nil)
		if err != nil || string(result.Value) != `{"value":42}` {
			t.Fatalf("Widget permissions: %s %v", result.Value, err)
		}
	})
	t.Run("source", func(t *testing.T) {
		directory := t.TempDir()
		entry := filepath.Join(directory, "load.js")
		write(entry, `import {client} from "@newsnext/sdk"
export async function load() {
  await client.board.list()
  return {items:[]}
}`)
		source := &Source{ID: "probe", Directory: directory, Revision: "fixed", Dependencies: map[string]string{entry: fileHash(entry)}, Definition: []byte(`{"title":"Probe","color":"blue","feeds":[{"id":"test","network":[],"loader":{"type":"custom","load":"./load.js#load"}}]}`)}
		if err := source.compile(ctx, source.Definition); err != nil {
			t.Fatal(err)
		}
		_, err := app.executeFeed(ctx, source.execution("test"), Object{}, nil, nil)
		if err == nil || errorValue(err).Code != "FORBIDDEN" {
			t.Fatalf("Unexpected Source permission: %v", err)
		}
	})
}

func TestSDKHelp(t *testing.T) {
	s := browserTestApp(t)
	help := func(path string) any { return s.methodHelp(trustedActions, path, false) }
	modules := help("").([]string)
	if !slices.Contains(modules, "history") || !slices.Contains(modules, "feed") || slices.Contains(modules, "daemon") {
		t.Fatal(modules)
	}
	for _, name := range []string{"run", "developer", "application.replace", "daemon.getLogs", "board.missing", "history.query", "actions.execute"} {
		if help(name) != nil {
			t.Fatalf("Exposed %s", name)
		}
	}
	for _, m := range s.methodHelp(trustedActions, "board", true).([]Object) {
		if len(m) != 3 || text(m["description"]) == "" {
			t.Fatal(m)
		}
	}
	for _, method := range contracts.SDK {
		detail := object(help("client." + method.Name))
		if len(detail) != 5 || text(detail["signature"]) == "" || text(detail["example"]) == "" || text(detail["description"]) == "" || text(detail["kind"]) == "" {
			t.Fatal(method.Name, detail)
		}
		if builtinMethods[method.Name] == nil {
			continue
		}
		input := Object{}
		if method.Example != "" {
			if err := json.Unmarshal([]byte(method.Example), &input); err != nil {
				t.Fatal(method.Name, err)
			}
		}
		if _, err := validateRequest(method.Name, input); err != nil {
			t.Fatal(method.Name, err)
		}
	}
	for _, name := range []string{"feed.debug", "feed.load", "liveCard.load", "widget.debug", "widget.load", "liveWidget.load"} {
		if object(help(name))["kind"] != "command" {
			t.Fatalf("%s must advertise that it can trigger a load", name)
		}
	}
	for _, scope := range []actionScope{widgetLoaderActions, widgetViewActions} {
		if object(s.methodHelp(scope, "liveCard.load", false))["kind"] != "command" || s.methodHelp(scope, "liveWidget.load", false) != nil {
			t.Fatal("Incorrect placement load permissions", scope)
		}
	}
	for _, name := range []string{"widget.load", "widget.readSnapshot"} {
		view := object(s.methodHelp(widgetViewActions, name, true))
		if view["example"] != "return await client."+name+"()" || strings.Contains(text(view["signature"]), "widgetId") || strings.Contains(string(raw(view["inputSchema"])), "widgetId") {
			t.Fatal(view)
		}
		input := object(object(s.methodHelp(trustedActions, name, true))["inputSchema"])
		if object(input["properties"])["widgetId"] == nil || !slices.Contains(stringArray(input["required"]), "widgetId") {
			t.Fatal("Missing Widget definition ID", input)
		}
	}
	if s.methodHelp(widgetViewActions, "board.create", true) != nil || s.methodHelp(widgetLoaderActions, "widget.load", true) != nil {
		t.Fatal("help exposed an unavailable method")
	}
}
