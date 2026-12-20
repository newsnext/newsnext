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
	const manifest = `{"description":"Example","inputSchema":{"type":"object"},"outputSchema":{"type":"object"}}`
	install := func(directory, code string) {
		t.Helper()
		write(filepath.Join(directory, "action.json"), manifest)
		write(filepath.Join(directory, "index.mjs"), code)
	}
	local := filepath.Join(app.Config.Actions, "echo")
	install(local, `export default async input => input`)
	plugin := filepath.Join(app.Config.Plugins, "sample")
	write(filepath.Join(plugin, "plugin.json"), `{"name":"Sample"}`)
	dir := filepath.Join(plugin, "actions", "echo")
	write(filepath.Join(plugin, "lib", "echo.mjs"), `export function echo(input) { return input }`)
	install(dir, `export {echo as default} from "../../lib/echo.mjs"`)
	// A package cannot replace a built-in or make a mutation available to Widgets.
	conflict := filepath.Join(app.Config.Plugins, "board")
	write(filepath.Join(conflict, "plugin.json"), `{"name":"Board"}`)
	install(filepath.Join(conflict, "actions", "create"), `export default async () => ({shadowed:true})`)
	if err := app.catalog.Refresh(ctx); err != nil {
		t.Fatal(err)
	}

	list := func(filter Object) []ActionDescriptor {
		t.Helper()
		value, err := app.Call(ctx, "actions.list", filter)
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(string(raw(value)), app.Config.Root) {
			t.Fatal("Action discovery exposed a local path")
		}
		return value.([]ActionDescriptor)
	}
	if got := list(Object{"origin": "plugin"}); len(got) != 1 || got[0].Name != "sample.echo" || got[0].PluginID != "sample" || got[0].PluginName != "Sample" || got[0].Kind != "command" {
		t.Fatalf("Plugin discovery: %v", got)
	}
	if got := list(Object{"prefix": "sample.", "origin": "local"}); len(got) != 0 {
		t.Fatal("Filters must intersect", got)
	}
	if got := list(Object{"name": "board.create"}); len(got) != 1 || got[0].Origin != "builtin" || got[0].Kind != "mutation" {
		t.Fatal("Plugin shadowed a built-in", got)
	}
	if _, err := app.Call(ctx, "app.action", Object{"name": "sample.echo", "input": Object{}}); err == nil || errorValue(err).Code != "ACTION_NOT_AVAILABLE" {
		t.Fatalf("Application RPC reached an installed Action: %v", err)
	}

	t.Run("widget view", func(t *testing.T) {
		values, err := app.widgetCall(ctx, Object{"version": 1, "method": "actions.list"})
		if err != nil {
			t.Fatal(err)
		}
		found := false
		for _, a := range values.([]any)[0].([]ActionDescriptor) {
			if a.Kind != "query" || a.Origin != "builtin" || strings.HasPrefix(a.Name, "developer.") || a.Name == "daemon.getLogs" {
				t.Fatal("View advertised a forbidden Action", a.Name)
			}
			found = found || a.Name == "board.list"
		}
		if !found {
			t.Fatal("Missing board.list")
		}
		for _, name := range []string{"sample.echo", "echo", "board.create", "developer.runFeed"} {
			_, err := app.widgetCall(ctx, Object{"version": 1, "method": "actions.execute", "name": name, "input": Object{}})
			if err == nil || errorValue(err).Code != "FORBIDDEN" {
				t.Fatalf("View access to %s: %v", name, err)
			}
		}
	})
	t.Run("widget loader", func(t *testing.T) {
		wd := filepath.Join(app.Config.Widgets, "probe")
		write(filepath.Join(wd, "data.mjs"), `export async function load(_, {client}) {
  const {actions} = client
  if ((await actions.list({origin:"local"})).length) throw new Error("Local Actions visible")
  const visible = await actions.list({prefix:"sample."})
  if (visible.length !== 1 || visible[0].origin !== "plugin") throw new Error("Missing plugin Action")
  for (const name of ["echo","board.create","developer.runFeed"]) {
    if ((await actions.list({name})).length) throw new Error("Denied Action visible: "+name)
    try { await actions.execute(name); throw new Error("Unexpected permission: "+name) }
    catch(e) { if (e.code !== "FORBIDDEN") throw e }
  }
  return actions.execute("sample.echo", {value:42})
}`)
		result, err := app.widgets.loadWidget(ctx, wd, Object{"title": "Probe", "loader": Object{"type": "custom", "load": "./data.mjs#load"}}, Object{}, Object{"widgetId": "probe"})
		if err != nil || string(result.Value) != `{"value":42}` {
			t.Fatalf("Widget could not run a plugin Action with a shared module: %s %v", result.Value, err)
		}
	})
	t.Run("source", func(t *testing.T) {
		directory := t.TempDir()
		entry := filepath.Join(directory, "load.mjs")
		write(entry, `import {client} from "@newsnext/sdk"
export async function load() {
  await client.actions.execute("sample.echo", {value:42})
  return {items:[]}
}`)
		source := &Source{ID: "probe", Directory: directory, Revision: "fixed", Dependencies: map[string]string{entry: fileHash(entry)}, Definition: []byte(`{"title":"Probe","color":"blue","feeds":[{"id":"test","network":[],"loader":{"type":"custom","load":"./load.mjs#load"}}]}`)}
		if err := source.compile(ctx, source.Definition); err != nil {
			t.Fatal(err)
		}
		_, err := app.executeFeed(ctx, source.execution("test"), Object{}, nil, nil)
		if err == nil || errorValue(err).Code != "FORBIDDEN" {
			t.Fatalf("Unexpected Source permission: %v", err)
		}
	})
	t.Run("script Actions cannot delegate", func(t *testing.T) {
		const probe = `import {client, createClient} from "@newsnext/sdk"
export default async function(input, ctx) {
  if (!input.probe) return input
  if ("client" in ctx || "__newsnextTransport" in globalThis) throw new Error("Application transport exposed")
  async function denied(call) {
    try { await call() }
    catch (e) { if (e.code === "FORBIDDEN") return; throw e }
    throw new Error("Unexpected permission: "+call)
  }
  await denied(() => client.actions.list())
  await denied(() => client.actions.board.list())
  await denied(() => client.history.export({datasetId:"test"}).next())
  await denied(() => client.widgets.data({widgetId:"probe"}))
  await denied(() => client.actions.runDirectory(input.directory))
  for (const name of ["echo", "sample.echo", "sample.probe", "probe", "other.echo"]) {
    await denied(() => createClient().actions.execute(name))
  }
  return {checked:true}
}`
		standalone := filepath.Join(app.Config.Actions, "probe")
		install(standalone, probe)
		install(filepath.Join(plugin, "actions", "probe"), probe)
		other := filepath.Join(app.Config.Plugins, "other")
		write(filepath.Join(other, "plugin.json"), `{"name":"Other"}`)
		install(filepath.Join(other, "actions", "echo"), `export default async input => input`)
		if err := app.catalog.Refresh(ctx); err != nil {
			t.Fatal(err)
		}
		input := Object{"probe": true, "directory": local}
		for _, name := range []string{"probe", "sample.probe"} {
			value, err := app.Call(ctx, "actions.execute", Object{"name": name, "input": input})
			if err != nil || !boolean(object(value)["checked"]) {
				t.Fatalf("%s: %v %v", name, value, err)
			}
		}
		value, err := app.Call(ctx, "actions.runDirectory", Object{"directory": standalone, "input": input})
		if err != nil || !boolean(object(value)["checked"]) {
			t.Fatalf("Development Action: %v %v", value, err)
		}
	})
	t.Run("SDK timeout and cancellation", func(t *testing.T) {
		install(filepath.Join(app.Config.Actions, "slow"), `export default async () => {
  await new Promise(resolve => setTimeout(resolve, 10000))
  return {}
}`)
		if err := app.catalog.Refresh(ctx); err != nil {
			t.Fatal(err)
		}
		code := `
const run = options => client.actions.execute("slow", {}, options).catch(e => e.name === "AbortError" ? e.name : e.code)
const timedOut = await run({timeoutMs: 25})
const controller = new AbortController()
setTimeout(() => controller.abort(), 25)
return [timedOut, await run({signal: controller.signal}), await client.actions.execute("echo", {ok:true})]`
		result, err := app.Call(ctx, "javascript.eval", Object{"script": code, "timeoutMs": 3000})
		if err != nil || strings.TrimSpace(text(object(result)["stdout"])) != `["TIMEOUT","AbortError",{"ok":true}]` {
			t.Fatalf("SDK call lifetime: %v %v", result, err)
		}
	})
	t.Run("manifest edits", func(t *testing.T) {
		execute := func() error {
			_, err := app.Call(ctx, "actions.execute", Object{"name": "sample.echo", "input": Object{}})
			return err
		}
		write(filepath.Join(dir, "action.json"), `{"description":"Required","inputSchema":{"type":"object","required":["id"]},"outputSchema":{}}`)
		if err := execute(); err == nil || !strings.Contains(err.Error(), "id") {
			t.Fatal("Input schema not enforced", err)
		}
		write(filepath.Join(dir, "action.json"), `{"description":"Required","inputSchema":{"type":"object"},"outputSchema":{"type":"string"}}`)
		if err := execute(); err == nil || !strings.Contains(err.Error(), "string") {
			t.Fatal("Output schema not enforced", err)
		}
		write(filepath.Join(dir, "action.json"), `{}`)
		if err := execute(); err == nil || errorValue(err).Code != "ACTION_NOT_AVAILABLE" {
			t.Fatal("Invalid manifest executed", err)
		}
		if len(list(Object{"name": "sample.echo"})) != 0 {
			t.Fatal("Invalid manifest advertised")
		}
	})
}
