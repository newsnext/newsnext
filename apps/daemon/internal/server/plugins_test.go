package server

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestPluginNamespaceIsolation(t *testing.T) {
	app := browserTestApp(t)
	for _, id := range []string{"list", "has", "execute"} {
		if err := writePrivateBytes(filepath.Join(app.Config.Plugins, id, "index.js"), []byte(`export default {setup(ctx){ctx.registerActions({ping:()=>"pong"})}}`)); err != nil {
			t.Fatal(err)
		}
	}
	if err := app.refreshPlugins(t.Context()); err != nil {
		t.Fatal(err)
	}
	if help := object(app.methodHelp(trustedActions, "plugins.list.ping", false)); help["returns"] != "JSON" {
		t.Fatalf("Undeclared Plugin result should stay opaque: %v", help)
	}
	result, err := app.Call(t.Context(), "javascript.eval", Object{"script": `const ids = await client.help({ path: "plugins" })
 return await Promise.all(ids.map(id => client.plugins[id.split(".")[1]].ping()))`})
	if err != nil || strings.TrimSpace(text(object(result)["stdout"])) != `["pong","pong","pong"]` {
		t.Fatal(result, err)
	}
}

func TestPluginEntryExtensions(t *testing.T) {
	app := browserTestApp(t)
	for _, name := range []string{"index.mjs", "index.mts", "index.js", "index.ts"} {
		path := filepath.Join(app.Config.Plugins, "sample", name)
		if err := writePrivateBytes(path, []byte(`export default {setup(ctx){ctx.registerActions({read:()=>1})}}`)); err != nil {
			t.Fatal(err)
		}
		p, err := app.discoverPlugin(t.Context(), "sample", nil)
		switch name {
		case "index.mjs", "index.mts":
			if err == nil || !strings.Contains(err.Error(), "expected index.js or index.ts") {
				t.Fatalf("Unexpected entry discovery for %s: %v", name, err)
			}
		case "index.js":
			if err != nil || filepath.Base(p.entry) != name {
				t.Fatalf("Expected index.js to be the only entry: %v", err)
			}
		case "index.ts":
			if err == nil || !strings.Contains(err.Error(), "multiple Plugin entry points") {
				t.Fatalf("Expected ambiguous Plugin entry points: %v", err)
			}
		}
	}
}

func TestPluginActionRegistration(t *testing.T) {
	app := browserTestApp(t)
	ctx := t.Context()
	write := func(path, body string) {
		t.Helper()
		if err := writePrivateBytes(filepath.Join(app.Config.Plugins, path), []byte(body)); err != nil {
			t.Fatal(err)
		}
	}
	reload := func() {
		t.Helper()
		if _, err := app.Call(ctx, "catalog.reload", Object{}); err != nil {
			t.Fatal(err)
		}
	}
	call := func(name string, input Object) (any, error) {
		return app.Call(ctx, "plugins."+name, input)
	}
	write("tools/label.ts", `export const label = "first"`)
	write("tools/probe.ts", `import * as sdk from "@newsnext/sdk"
 export function probe() {
   return [typeof sdk.client,typeof globalThis.__newsnextTransport,typeof globalThis.__newsnextExec,typeof globalThis.fetch].join(",")
 }`)
	write("tools/index.ts", `import {probe} from "./probe.ts"
 import {definePlugin,defineAction,Type} from "@newsnext/sdk/plugin"
 import {label} from "./label.ts"
 let count = 0
 const echo = defineAction({
   description: "Echo text",
   params: Type.Object({text:Type.String()}),
   result: Type.String(),
   run({text}) {return label + ":" + text + ":" + ++count}
 })
 export default definePlugin({
  setup(ctx) {
    ctx.registerActions({echo, probe, wrong: defineAction({params:Type.Object({}),result:Type.String(),run:()=>42})})
  }
 })`)
	for _, id := range []string{"board", "__proto__", "then"} {
		write(id+"/index.js", `export default {setup(ctx){ctx.registerActions({blocked:()=>1})}}`)
	}
	write("duplicates/index.js", `export default {setup(ctx){ctx.registerActions({echo:()=>1});ctx.registerActions({echo:()=>2})}}`)
	write("broken/index.js", `export default {setup(ctx){ctx.registerActions({echo:()=>1});throw Error("setup failed")}}`)
	write("remote/index.js", `import {defineAction} from "@newsnext/sdk";export default {setup(ctx){ctx.registerActions({echo:defineAction({params:{$ref:"file:///nonexistent"},result:{},run:()=>1})})}}`)
	reload()
	listed, err := app.Call(ctx, "help", Object{"path": "plugins.tools"})
	if err != nil {
		t.Fatal(err)
	}
	actions := listed.([]Object)
	if len(app.plugins.current.Load().byName) != 3 || len(actions) != 3 || actions[0]["name"] != "plugins.tools.echo" || actions[0]["description"] != "Echo text" {
		t.Fatal(listed)
	}
	for name, want := range map[string]string{
		"broken.echo":     `Plugin "broken" failed to load`,
		"remote.echo":     `Plugin "remote" failed to load`,
		"duplicates.echo": `Plugin "duplicates" failed to load`,
		"absent.echo":     `Plugin "absent" is not installed`,
		"tools.typo":      `Plugin "tools" has no Action "typo"`,
		"board.typo":      `Plugin "board" failed to load`,
	} {
		if _, err := call(name, Object{}); err == nil || errorValue(err).Code != "ACTION_NOT_AVAILABLE" || !strings.Contains(err.Error(), want) {
			t.Fatal(name, err)
		}
	}
	for range 2 {
		reload()
		result, err := call("tools.echo", Object{"text": "OK"})
		if err != nil || result != "first:OK:1" {
			t.Fatal(result, err)
		}
	}
	if _, err := call("tools.echo", Object{"text": false}); err == nil {
		t.Fatal("unchecked input")
	}
	if _, err := call("tools.wrong", Object{}); err == nil || errorValue(err).Code != "INVALID_ACTION_RESULT" {
		t.Fatal(err)
	}
	if result, err := call("tools.probe", Object{}); err != nil || result != "undefined,undefined,undefined,undefined" {
		t.Fatal(err)
	}
	if _, err := app.webCall(ctx, "plugins.tools.echo", Object{"text": "ok"}, ""); err == nil || errorValue(err).Code != "FORBIDDEN" {
		t.Fatal("native application selected a plugin")
	}
	if _, err := app.widgetCall(ctx, Object{"version": 1, "method": "plugins.tools.echo", "input": Object{"text": "hi"}}); err == nil || errorValue(err).Code != "FORBIDDEN" {
		t.Fatal(err)
	}
	list, err := app.widgetCall(ctx, Object{"version": 1, "method": "help", "path": "plugins.tools"})
	if err != nil || list.([]any)[0] != nil {
		t.Fatal(list, err)
	}
	eval, err := app.Call(ctx, "javascript.eval", Object{"script": `
 if (!await client.help({ path: "plugins.tools.echo" }) || await client.help({ path: "plugins.tools.typo" }) || !await client.help({ path: "board.list" })) throw Error("discovery failed")
 const {tools} = client.plugins
 if (await tools.probe()!=="undefined,undefined,undefined,undefined") throw Error("Plugin inherited the host")
 if (await tools.echo({text:"first"}) !== "first:first:1") throw Error("stale state")
 for (const run of [()=>tools.echo({text:false}),()=>tools.wrong()]) {
   try {await run(); throw Error("expected schema rejection")}catch(error){if(!error.code)throw error}
 }
 return await client.plugins.tools.echo({text:"eval"})`})
	if err != nil || !strings.Contains(text(object(eval)["stdout"]), "first:eval:2") {
		t.Fatal(eval, err)
	}
	dir := filepath.Join(app.Config.Widgets, "example")
	for file, body := range map[string]string{
		"widget.json": `{"title":"Example","loader":{"type":"custom","load":"./data.js#load"}}`,
		"data.js":     `export async function load(_, {client}){if (!await client.help({ path: "plugins.tools.echo" })) throw Error("no tools");await client.plugins.tools.echo({text:"one"});return client.plugins.tools.echo({text:"widget"})}`,
	} {
		if err := writePrivateBytes(filepath.Join(dir, file), []byte(body)); err != nil {
			t.Fatal(err)
		}
	}
	run := func(want string) {
		t.Helper()
		result, err := app.widgets.execute(ctx, widgetDataRequest{widgetID: "example", trigger: "visible"})
		if err != nil || object(result)["data"] != want {
			t.Fatal(result, err)
		}
	}
	run("first:widget:2")
	first := app.plugins.current.Load().byID["tools"]
	write("tools/label.ts", `export const label="second"`)
	reload()
	run("second:widget:2")
	second := app.plugins.current.Load().byID["tools"]
	if first == second {
		t.Fatal("changed dependency did not replace the Plugin runtime")
	}
	if err := os.RemoveAll(filepath.Join(app.Config.Plugins, "tools")); err != nil {
		t.Fatal(err)
	}
	reload()
	if app.plugins.current.Load().byID["tools"] != nil {
		t.Fatal("removed Plugin runtime is still active")
	}
	if _, err := call("tools.echo", Object{"text": "gone"}); err == nil || !strings.Contains(err.Error(), "not installed") {
		t.Fatal(err)
	}
}

func TestPluginActionDependencies(t *testing.T) {
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("NEWSNEXT_PLUGINS_PATH", dir)
	app := browserTestApp(t)
	ctx := t.Context()
	write := func(path, body string) {
		t.Helper()
		if err := writePrivateBytes(path, []byte(body)); err != nil {
			t.Fatal(err)
		}
	}
	entry := filepath.Join(dir, "sample", "index.js")
	extra := filepath.Join(dir, "sample", "extra.js")
	write(entry, `export default {setup(ctx){ctx.registerActions({read:async ({path})=>(await import(path)).default})}}`)
	write(extra, "export default 1")
	write(filepath.Join(dir, "sample", "node_modules", "fixture", "index.js"), "export default 2")
	if err := app.refreshPlugins(ctx); err != nil {
		t.Fatal(err)
	}
	action := app.plugins.current.Load().find("sample.read")
	if action == nil || action.owner.dependencies[extra] != "" {
		t.Fatal("expected a runtime-only import")
	}
	write(filepath.Join(app.Config.Widgets, "caller", "widget.json"), `{"title":"Caller","loader":{"type":"custom","load":"./data.js#load"}}`)
	write(filepath.Join(app.Config.Widgets, "caller", "data.js"), `export function load(_, {client}) {
  return client.plugins.sample.read({path:"./node_modules/fixture/index.js"})
}`)
	if _, err := app.widgets.execute(ctx, widgetDataRequest{widgetID: "caller"}); err == nil || !strings.Contains(err.Error(), "node_modules") {
		t.Fatal("a Plugin in the caller VM must reject node_modules", err)
	}
	begin := func() func(map[string]string) error {
		t.Helper()
		call, err := app.beginPluginAction(ctx, action, Object{})
		if err != nil {
			t.Fatal(err)
		}
		return func(deps map[string]string) error {
			_, _, err := call.Finish(1, deps)
			return err
		}
	}
	checkAborted := func(err error) {
		t.Helper()
		if err == nil || errorValue(scriptError(err)).Code != "ABORTED" {
			t.Fatalf("expected ABORTED, got %v", err)
		}
	}
	loaded := map[string]string{}
	widgetCtx := context.WithValue(ctx, widgetFeedsKey{}, &widgetFeeds{dependencies: loaded})
	out, err := app.Call(widgetCtx, "javascript.eval", Object{"script": `return await client.plugins.sample.read({path:"./extra.js"})`})
	if err != nil || loaded[entry] != fileHash(entry) || loaded[extra] != fileHash(extra) {
		t.Fatal("missing Widget dependency", loaded, out, err)
	}
	checkAborted(begin()(map[string]string{entry: "stale"}))
	finish := begin()
	write(extra, "export default 2")
	checkAborted(finish(loaded))
	finish = begin()
	write(entry, "export default null")
	checkAborted(finish(action.owner.dependencies))
	_, err = app.beginPluginAction(ctx, action, Object{})
	checkAborted(err)
}

func TestPluginActionJSONSnapshots(t *testing.T) {
	t.Setenv("NEWSNEXT_PLUGINS_PATH", t.TempDir())
	app := browserTestApp(t)
	ctx := t.Context()
	if err := writePrivateBytes(filepath.Join(app.Config.Plugins, "sample", "index.js"), []byte(`
 import {defineAction,Type} from "@newsnext/sdk/plugin"
 export default {setup(ctx){
   let saved, writes=0
   const edit=defineAction({
     params:Type.Object({items:Type.Array(Type.String(),{maxItems:1})}),
     result:Type.Object({items:Type.Array(Type.String(),{minItems:2})}),
     run(input) {
       input.items.push("二")
       saved = input
       return {toJSON(){writes++;return saved}}
     }
   })
   ctx.registerActions({edit,saved:()=>[saved.items,writes],empty:()=>undefined,bad:()=>()=>{}})
 }}`)); err != nil {
		t.Fatal(err)
	}
	if err := app.refreshPlugins(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := app.Call(ctx, "plugins.sample.edit", Object{"items": []string{"one"}}); err != nil {
		t.Fatal(err)
	}
	out, err := app.Call(ctx, "javascript.eval", Object{"script": `
 const {sample}=client.plugins
 let reads=0
 const items=["一"]
 const result=await sample.edit({toJSON(){reads++;return {z:1,items,a:1.5,omitted:undefined}}})
 if (reads!==1 || items.length!==1 || Object.keys(result).join(",")!=="z,items,a" || result.a!==1.5)
   throw Error("invalid input snapshot")
 result.items.push("三")
 const [saved,writes]=await sample.saved()
 if (writes!==1 || saved.join(",")!=="一,二" || await sample.empty()!==null) throw Error("invalid result snapshot")
 if (await sample.bad().catch(e=>e.code)!=="INVALID_ACTION_RESULT") throw Error("non-JSON result")
 return true`})
	if err != nil || strings.TrimSpace(text(object(out)["stdout"])) != "true" {
		t.Fatal(out, err)
	}
}

func TestPluginConcurrentCallers(t *testing.T) {
	app := browserTestApp(t)
	if err := writePrivateBytes(filepath.Join(app.Config.Plugins, "sample", "index.js"), []byte(`
 let calls = 0
 export default {setup(ctx){ctx.registerActions({ping:()=>++calls})}}`)); err != nil {
		t.Fatal(err)
	}
	if err := app.refreshPlugins(t.Context()); err != nil {
		t.Fatal(err)
	}

	// Hold every caller at the SDK boundary until all four baseline VMs are busy.
	const callers = 4
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	host := app.evalHost()
	var ready atomic.Int32
	gate := make(chan struct{})
	host.SDK = func(ctx context.Context, input Object, yield func(any) error) error {
		if ready.Add(1) == callers {
			close(gate)
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-gate:
			if input["method"] != "status" {
				return errors.New("Action crossed the SDK transport")
			}
			return yield(Object{})
		}
	}
	var workers sync.WaitGroup
	for range callers {
		workers.Go(func() {
			_, err := app.engine.Run(ctx, "evaluate", Object{"script": `
 await client.status()
 const {sample}=client.plugins
 if (await sample.ping()!==1 || await sample.ping()!==2) throw Error("unexpected Plugin state")`}, "", host)
			if err != nil {
				t.Error(err)
			}
		})
	}
	workers.Wait()
	result, err := app.Call(ctx, "plugins.sample.ping", Object{})
	if err != nil || number(result) != 1 {
		t.Fatal("unexpected shared Plugin state", result, err)
	}
}

func TestPluginRecoversAfterBlockedHandler(t *testing.T) {
	app := browserTestApp(t)
	if err := writePrivateBytes(filepath.Join(app.Config.Plugins, "sample", "index.js"), []byte(`
 export default {setup(ctx){
   let calls=0
   ctx.registerActions({ping:()=>++calls, hang(){while(true){}}})
 }}`)); err != nil {
		t.Fatal(err)
	}
	if err := app.refreshPlugins(t.Context()); err != nil {
		t.Fatal(err)
	}
	call := func(name string) (any, error) {
		ctx, cancel := context.WithTimeout(t.Context(), 100*time.Millisecond)
		defer cancel()
		return app.Call(ctx, "plugins.sample."+name, Object{})
	}

	if result, err := call("ping"); err != nil || number(result) != 1 {
		t.Fatal(result, err)
	}
	if _, err := call("hang"); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal(err)
	}
	if _, err := app.Call(t.Context(), "javascript.eval", Object{"script": `return await client.plugins.sample.hang({},{timeoutMs:50})`}); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal("unresponsive inline plugin", err)
	}
	if result, err := call("ping"); err != nil || number(result) != 1 {
		t.Fatal("failed to recover", result, err)
	}
}

func TestPluginNetwork(t *testing.T) {
	app := browserTestApp(t)
	var calls atomic.Int32
	app.httpClient = &http.Client{Transport: requestRoundTripper(func(r *http.Request) (*http.Response, error) {
		calls.Add(1)
		if r.URL.String() != "https://example.org/test" {
			t.Errorf("unexpected URL %s", r.URL)
		}
		return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader("ok")), Request: r}, nil
	})}
	if err := writePrivateBytes(filepath.Join(app.Config.Plugins, "demo", "index.js"), []byte(`
 import {definePlugin} from "@newsnext/sdk"
 export default definePlugin({network:[{host:"example.org",path:"/test"}],setup(ctx){
  if (globalThis.fetch || ctx.fetch || ctx.client) throw new Error("discovery has I/O")
  ctx.registerActions({get:async ({url},{fetch,signal})=>(await fetch(url,{signal,retry:0})).text()})
 }})`)); err != nil {
		t.Fatal(err)
	}
	if err := app.refreshPlugins(t.Context()); err != nil {
		t.Fatal(err)
	}
	get := func(path string) (any, error) {
		return app.Call(t.Context(), "plugins.demo.get", Object{"url": "https://example.org/" + path})
	}
	if _, err := get("denied"); err == nil || !strings.Contains(err.Error(), "network rule") {
		t.Fatal(err)
	}
	if result, err := get("test"); err != nil || result != "ok" || calls.Load() != 1 {
		t.Fatal(result, err, calls.Load())
	}
}

// Each iteration includes a fresh eval. Compare one call with repeated calls
// to distinguish VM and module setup from the cost of invoking the handler.
func BenchmarkPluginAction(b *testing.B) {
	b.Setenv("NEWSNEXT_PLUGINS_PATH", b.TempDir())
	app := browserTestApp(b)
	ctx := b.Context()
	if err := writePrivateBytes(filepath.Join(app.Config.Plugins, "sample", "index.js"), []byte(`
 import {defineAction, Type} from "@newsnext/sdk/plugin"
 const echo = defineAction({params:Type.Object({x:Type.String()}),result:Type.String(),run:({x})=>x})
 export default {setup(ctx){ctx.registerActions({echo})}}`)); err != nil {
		b.Fatal(err)
	}
	if err := app.refreshPlugins(ctx); err != nil {
		b.Fatal(err)
	}
	for _, tc := range []struct {
		name        string
		size, calls int
	}{
		{"small", 1, 1},
		{"smallRepeated", 1, 51},
		{"24KiB", 8192, 1},
		{"24KiBRepeated", 8192, 11},
	} {
		b.Run(tc.name, func(b *testing.B) {
			input := Object{"script": fmt.Sprintf(`
 const x="中".repeat(%d)
 for(let i=0;i<%d;i++) if(await client.plugins.sample.echo({x})!==x) throw Error("bad echo")
 return true`, tc.size, tc.calls)}
			b.ReportAllocs()
			for b.Loop() {
				if _, err := app.Call(ctx, "javascript.eval", input); err != nil {
					b.Fatal(err)
				}
			}
		})
	}
}
