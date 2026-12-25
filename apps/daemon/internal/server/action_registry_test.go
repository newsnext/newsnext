package server

import (
	"path/filepath"
	"strings"
	"testing"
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
		values, err := app.widgetCall(ctx, Object{"version": 1, "method": "actions.list"})
		if err != nil {
			t.Fatal(err)
		}
		found := false
		for _, a := range values.([]any)[0].([]ActionDescriptor) {
			if a.Kind != "query" || strings.HasPrefix(a.Name, "developer.") || a.Name == "daemon.getLogs" || a.Name == "liveWidget.readSnapshot" || a.Name == "liveWidget.load" {
				t.Fatal("View advertised a forbidden Action", a.Name)
			}
			found = found || a.Name == "board.list"
		}
		if !found {
			t.Fatal("Missing board.list")
		}
		for _, name := range []string{"feed.load", "board.create", "developer.runFeed", "liveWidget.readSnapshot", "liveWidget.load"} {
			_, err := app.widgetCall(ctx, Object{"version": 1, "method": "actions.execute", "name": name, "input": Object{}})
			if err == nil || errorValue(err).Code != "FORBIDDEN" {
				t.Fatalf("View access to %s: %v", name, err)
			}
		}
	})
	t.Run("widget loader", func(t *testing.T) {
		wd := filepath.Join(app.Config.Widgets, "probe")
		write(filepath.Join(wd, "data.js"), `export async function load(_, {client}) {
  const {actions} = client
  if (!(await actions.list({name:"feed.load"})).length) throw new Error("Missing feed.load")
  for (const name of ["board.create","developer.runFeed","feed.cancel","liveWidget.readSnapshot","liveWidget.load"]) {
    if ((await actions.list({name})).length) throw new Error("Denied Action visible: "+name)
    try { await actions.execute(name); throw new Error("Unexpected permission: "+name) }
    catch(e) { if (e.code !== "FORBIDDEN") throw e }
  }
  return {value:42}
}`)
		result, err := app.widgets.loadWidget(ctx, wd, Object{"title": "Probe", "loader": Object{"type": "custom", "load": "./data.js#load"}}, Object{}, Object{"widgetId": "probe"}, app.browsers.Capture(""))
		if err != nil || string(result.Value) != `{"value":42}` {
			t.Fatalf("Widget permissions: %s %v", result.Value, err)
		}
	})
	t.Run("source", func(t *testing.T) {
		directory := t.TempDir()
		entry := filepath.Join(directory, "load.js")
		write(entry, `import {client} from "@newsnext/sdk"
export async function load() {
  await client.actions.board.list()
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
