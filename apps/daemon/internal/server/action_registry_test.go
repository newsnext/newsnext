package server

import (
	"context"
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
		loaderCtx := context.WithValue(ctx, actionScopeKey{}, widgetLoaderActions)
		for _, name := range []string{"status", "board.create", "feed.debug", "widget.load", "liveWidget.load"} {
			err := app.SDK(loaderCtx, Object{"version": 1, "method": name}, func(any) error { return nil })
			if err == nil || errorValue(err).Code != "FORBIDDEN" {
				t.Fatalf("Loader access to %s: %v", name, err)
			}
		}
		wd := filepath.Join(app.Config.Widgets, "probe")
		write(filepath.Join(wd, "data.js"), `export async function load(_, {client}) {
  if (!await client.help({ path: "feed.load" })) throw new Error("Missing feed.load")
  for (const name of ["board.create", "feed.debug", "widget.debug", "feed.inspect", "feed.cancel", "liveWidget.readSnapshot", "liveWidget.load"]) {
    if (await client.help({ path: name })) throw new Error("Denied Action visible: "+name)
    const [group, method] = name.split(".")
    if (client[group][method] !== undefined) throw new Error("Denied method present: "+name)
  }
  if ("status" in client || "load" in client.widget) throw new Error("Unexpected method")
  for (const group of ["board","feed","source","liveCard","liveWidget","widget","history","cache"]) {
    const names = (await client.help({path:group})).map(m => m.name.split(".")[1]).sort()
    if (String(Object.keys(client[group]).sort()) !== String(names)) throw new Error("Wrong methods: "+group)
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
	for _, name := range []string{"history.latest", "history.search", "history.datasets", "history.collected", "history.changes", "cache.getOrComputeMany"} {
		detail := object(s.methodHelp(trustedActions, name, true))
		schema := object(detail["inputSchema"])
		fields := object(schema["properties"])
		if fields == nil || fields["type"] != nil || detail["outputSchema"] != nil {
			t.Fatal(name, detail)
		}
		switch name {
		case "history.collected", "history.changes":
			if !slices.Equal(stringArray(schema["required"]), []string{"from", "to"}) || fields["boardIds"] == nil || fields["cursor"] == nil {
				t.Fatal(schema)
			}
		case "history.latest":
			if fields["searchIn"] != nil || fields["keyword"] == nil {
				t.Fatal(schema)
			}
		case "history.search":
			if !slices.Contains(stringArray(schema["required"]), "keyword") {
				t.Fatal(schema)
			}
		case "history.datasets":
			if fields["limit"] != nil || fields["cursor"] != nil {
				t.Fatal(schema)
			}
		case "cache.getOrComputeMany":
			if fields["compute"] == nil || fields["entries"] != nil {
				t.Fatal(schema)
			}
		}
	}
	for _, method := range contracts.SDK {
		detail := object(help("client." + method.Name))
		if detail["inputSchema"] != nil || detail["outputSchema"] != nil || detail["name"] != method.Name {
			t.Fatal(method.Name, detail)
		}
		for _, field := range []string{"kind", "description", "signature", "returns", "example"} {
			if text(detail[field]) == "" {
				t.Fatalf("%s missing %s", method.Name, field)
			}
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
	for _, test := range []struct{ name, fields, code string }{
		{"feed.load", "items: { position, value }[]", "FEED_LOGIN_REQUIRED"},
		{"liveCard.load", "content: {", "LIVE_CARD_NOT_FOUND"},
		{"liveWidget.readSnapshot", " | null", "WIDGET_REFRESH_FAILED"},
		{"history.latest", "items: { cardId, feedId, metadata, value }[]", "INVALID_PARAMS"},
		{"history.changes", "added, missing, moved, updated", "INVALID_PARAMS"},
		{"history.export", "AsyncGenerator<", "DATASET_NOT_FOUND"},
	} {
		detail := jsonValue(help(test.name))
		if !strings.Contains(text(detail["returns"]), test.fields) || text(object(detail["errors"])[test.code]) == "" {
			t.Fatal(test.name, detail)
		}
		full := jsonValue(s.methodHelp(trustedActions, test.name, true))
		delete(full, "inputSchema")
		delete(full, "outputSchema")
		if canonical(detail) != canonical(full) {
			t.Fatal("Schemas changed the method help", test.name)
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
