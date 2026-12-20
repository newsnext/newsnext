package server

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
)

func TestActionExecRules(t *testing.T) {
	app := browserTestApp(t)
	ctx := t.Context()
	command := loaderTestCommand(t)
	args := []any{"-test.run=^TestLoaderCommandHelper$", "--", "literal *"}
	plugin := filepath.Join(app.Config.Plugins, "tools")
	directory := filepath.Join(plugin, "actions", "inspect")
	if err := writePrivate(filepath.Join(plugin, "plugin.json"), Object{"name": "Tools"}); err != nil {
		t.Fatal(err)
	}
	manifest := Object{"description": "Run", "inputSchema": Object{}, "outputSchema": Object{}}
	save := func() {
		t.Helper()
		if err := writePrivate(filepath.Join(directory, "action.json"), manifest); err != nil {
			t.Fatal(err)
		}
	}
	save()
	if err := writePrivateBytes(filepath.Join(directory, "index.mjs"), []byte(`
export default async function({command, args}, ctx) {
  if ("client" in ctx || "__newsnextTransport" in globalThis) throw Error("Unexpected application transport")
  return ctx.exec(command, args)
}`)); err != nil {
		t.Fatal(err)
	}
	if err := app.catalog.Refresh(ctx); err != nil {
		t.Fatal(err)
	}
	call := func(argv []any) (any, error) {
		return app.Call(ctx, "actions.execute", Object{"name": "tools.inspect", "input": Object{"command": command, "args": argv}})
	}
	denied := func(argv []any) {
		t.Helper()
		if _, err := call(argv); err == nil || errorValue(err).Code != "FORBIDDEN" {
			t.Fatalf("Expected command denial for %v: %v", argv, err)
		}
	}
	denied(args)
	manifest["exec"] = []any{Object{"command": command, "args": args}}
	save()
	denied([]any{})
	denied([]any{args[0], args[1], "different"})
	// Eval can pass input to the installed Action but cannot run a command directly.
	code := fmt.Sprintf(`
if ("__newsnextExec" in globalThis || "exec" in client) throw Error("Eval exposed command execution")
const result = await client.actions.execute("tools.inspect", {command:%q, args:%s})
return [result.stdout,result.stderr,result.exitCode]`, command, raw(args))
	got, err := app.Call(ctx, "javascript.eval", Object{"script": code})
	if err != nil || text(object(got)["stdout"]) != "[\"literal *\",\"diagnostic\",7]\n" {
		t.Fatalf("Installed Action command: %v %v", got, err)
	}
	manifest["exec"] = []any{Object{"command": command, "args": []any{}}}
	save()
	denied(args)
	manifest["exec"] = []any{Object{"command": command}}
	save()
	if got, err := call([]any{args[0], args[1], "json"}); err != nil || number(object(got)["exitCode"]) != 0 || !strings.Contains(text(object(got)["stdout"]), "Example") {
		t.Fatalf("Command with omitted argument rule: %v %v", got, err)
	}
	manifest["exec"] = []any{}
	save()
	denied(args)
}

func TestActionNetworkRules(t *testing.T) {
	app := browserTestApp(t)
	ctx := t.Context()
	var direct, browser atomic.Int32
	web := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		direct.Add(1)
		if r.URL.Path == "/redirect" {
			http.Redirect(w, r, "/other", http.StatusFound)
			return
		}
		body, err := io.ReadAll(r.Body)
		if err != nil || r.URL.Path != "/chat" || r.Method != "POST" || string(body) != `{"id":42}` ||
			r.Header.Get("Cookie") != "" || r.Header.Get("X-NewsNext-Transport") != "" {
			t.Errorf("Unexpected direct request: %s %s %s %v", r.Method, r.URL, body, err)
		}
		fmt.Fprint(w, `{"route":"direct"}`)
	}))
	defer web.Close()
	connectTestBrowser(t, app, "action", func(_ context.Context, name string, input Object) (any, error) {
		browser.Add(1)
		if name != "browser.fetch" || input["credentials"] != "omit" || input["redirect"] != "error" || input["url"] != web.URL+"/browser" {
			return nil, fmt.Errorf("Unexpected browser request: %s %s", name, raw(input))
		}
		return testHTTPResponse(text(input["url"]), 200, []byte(`{"route":"browser"}`)), nil
	})
	plugin := filepath.Join(app.Config.Plugins, "chat")
	directory := filepath.Join(plugin, "actions", "send")
	if err := writePrivate(filepath.Join(plugin, "plugin.json"), Object{"name": "Chat"}); err != nil {
		t.Fatal(err)
	}
	writeManifest := func(rules ...any) {
		t.Helper()
		manifest := Object{"description": "Send", "inputSchema": Object{}, "outputSchema": Object{}}
		if rules != nil {
			manifest["network"] = rules
		}
		if err := writePrivate(filepath.Join(directory, "action.json"), manifest); err != nil {
			t.Fatal(err)
		}
	}
	writeManifest()
	if err := writePrivateBytes(filepath.Join(directory, "index.mjs"), []byte(`
export default async function({url, method}, {fetch}) {
  return fetch(url, {
    method, credentials:"include", redirect:"follow",
    headers:{"X-NewsNext-Transport":"context", Cookie:"test=1"},
    ...(method === "POST" ? {json:{id:42}} : {}),
  }).json()
}`)); err != nil {
		t.Fatal(err)
	}
	if err := app.catalog.Refresh(ctx); err != nil {
		t.Fatal(err)
	}
	call := func(path, method string) (any, error) {
		return app.Call(ctx, "actions.execute", Object{"name": "chat.send", "input": Object{"url": web.URL + path, "method": method}})
	}
	deny := func(path, method string) {
		t.Helper()
		if _, err := call(path, method); err == nil || !strings.Contains(err.Error(), "has no network rule") || strings.Contains(err.Error(), "private") {
			t.Fatalf("Expected a redacted denial for %s %s: %v", method, path, err)
		}
	}
	deny("/chat", "POST")
	host := strings.TrimPrefix(web.URL, "http://")
	post := Object{"host": host, "scheme": "http", "methods": []string{"POST"}, "path": "/chat"}
	writeManifest(post, Object{"host": host, "scheme": "http", "path": "/browser", "transport": networkExtensionFetch},
		Object{"host": host, "scheme": "http", "path": "/redirect"})
	deny("/chat", "GET")
	deny("/other?private=1", "POST")
	for path, route := range map[string]string{"/chat": "direct", "/browser": "browser"} {
		method := "GET"
		if path == "/chat" {
			method = "POST"
		}
		if result, err := call(path, method); err != nil || object(result)["route"] != route {
			t.Fatalf("Route %s: %s %v", route, raw(result), err)
		}
	}
	if _, err := call("/redirect", "GET"); err == nil || errorValue(err).Code != "HTTP_ERROR" {
		t.Fatalf("Unexpected redirect result: %v", err)
	}
	writeManifest([]any{}...)
	deny("/chat", "POST")
	writeManifest(post, post)
	if got := app.registeredActions(ctx).list(Object{"name": "chat.send"}); len(got) != 0 {
		t.Fatal("Invalid routes advertised", got)
	}
	if _, err := call("/chat", "POST"); err == nil || errorValue(err).Code != "ACTION_NOT_AVAILABLE" {
		t.Fatalf("Invalid rules ran: %v", err)
	}
	if _, err := app.Call(ctx, "actions.runDirectory", Object{"directory": directory, "input": Object{}}); err == nil || !strings.Contains(err.Error(), "duplicate request selector") {
		t.Fatalf("Directory run ignored route validation: %v", err)
	}
	if direct.Load() != 2 || browser.Load() != 1 {
		t.Fatalf("Unexpected network activity: direct=%d browser=%d", direct.Load(), browser.Load())
	}
}

func TestActionImportBoundary(t *testing.T) {
	app := browserTestApp(t)
	ctx := t.Context()
	plugin := filepath.Join(app.Config.Plugins, "sample")
	dir := filepath.Join(plugin, "actions", "read")
	write := func(path, content string) {
		t.Helper()
		if err := writePrivateBytes(path, []byte(content)); err != nil {
			t.Fatal(err)
		}
	}
	write(filepath.Join(plugin, "plugin.json"), `{"name":"Sample"}`)
	write(filepath.Join(dir, "action.json"), `{"description":"Read","inputSchema":{},"outputSchema":{}}`)
	write(filepath.Join(plugin, "lib", "value.json"), `{"value":42}`)
	outside := filepath.Join(app.Config.Plugins, "outside.json")
	write(outside, `{"value":99}`)
	write(filepath.Join(dir, "notes.txt"), "private")
	entry := filepath.Join(dir, "index.mjs")
	write(entry, `import value from "../../lib/value.json" with {type:"json"}
export default () => value`)
	if err := app.catalog.Refresh(ctx); err != nil {
		t.Fatal(err)
	}
	run := func() (any, error) {
		return app.Call(ctx, "actions.execute", Object{"name": "sample.read", "input": Object{}})
	}
	if result, err := run(); err != nil || number(object(result)["value"]) != 42 {
		t.Fatalf("Package import: %v %v", result, err)
	}
	// A cached plugin compilation must not widen a standalone directory run.
	if _, err := app.Call(ctx, "actions.runDirectory", Object{"directory": dir, "input": Object{}}); err == nil || !strings.Contains(err.Error(), "package directory") {
		t.Fatalf("Directory run read its parent: %v", err)
	}
	for _, name := range []string{"node:fs", "node:fs/promises", "fs", "fs/promises"} {
		write(entry, fmt.Sprintf(`export default async () => { await import(%q); return {} }`, name))
		if _, err := run(); err == nil {
			t.Errorf("Imported %s", name)
		}
	}
	write(entry, `import data from "./notes.txt"; export default () => data`)
	if _, err := run(); err == nil || !strings.Contains(err.Error(), "package JSON") {
		t.Fatalf("Arbitrary asset read: %v", err)
	}
	write(entry, `import data from "../../../outside.json"; export default () => data`)
	if _, err := run(); err == nil || !strings.Contains(err.Error(), "package directory") {
		t.Fatalf("Cross-package import: %v", err)
	}
	if err := os.Symlink(outside, filepath.Join(dir, "link.json")); err != nil {
		t.Skip(err)
	}
	write(entry, `import data from "./link.json"; export default () => data`)
	if _, err := run(); err == nil || !strings.Contains(err.Error(), "package directory") {
		t.Fatalf("Symlink import: %v", err)
	}
}
