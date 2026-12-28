package server

import (
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
)

func TestWidgetFeedScope(t *testing.T) {
	app := browserTestApp(t)
	ctx := t.Context()
	write := func(dir, name, content string) {
		t.Helper()
		if err := writePrivateBytes(filepath.Join(dir, name), []byte(content)); err != nil {
			t.Fatal(err)
		}
	}
	source := `{"title":"Test","color":"blue","feeds":[{"id":"recent","params":{"label":{"type":"text","title":"Label","default":"default"}},"network":[],"loader":{"type":"custom","load":"./items.js#load"}}]}`
	install := func(dir, label string) {
		write(dir, "source.json", source)
		write(dir, "items.js", `import {label} from "./label.js"
export function load(params){return {items:[{title:label+" "+params.label,url:"https://example.org/"+label}]}}`)
		write(dir, "label.js", `export const label = "`+label+`"`)
	}
	install(filepath.Join(app.Config.Sources, "shared"), "public")
	for _, name := range []string{"first", "second", "none"} {
		dir := filepath.Join(app.Config.Widgets, name)
		if name != "none" {
			install(dir, name)
		}
		write(dir, "widget.json", `{"title":"Test","loader":{"type":"custom","load":"./widget.js#load"},"view":{"entry":"view.js"},"actions":{"check":"./widget.js#check"}}`)
		write(dir, "view.js", "export {}")
		write(dir, "widget.js", `export async function load(_, {client}) {
   const read = feedId => client.actions.feed.load({feedId,params:{label:"news"}})
   const [a,b] = await Promise.all([read("recent"),read("shared:recent")])
   const again = await read("recent")
   return {local:a.result.items[0].value.title[0], shared:b.result.items[0].value.title[0], cached:again.fetchProtected}
  }
  export async function check(input,{client}) {return (await client.actions.feed.load(input)).result.items[0].value.title[0]}`)
	}
	if _, err := app.Call(ctx, "catalog.reload", Object{}); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"first", "second"} {
		value, err := app.widgets.execute(ctx, widgetDataRequest{widgetID: name})
		if err != nil || canonical(object(value)["data"]) != canonical(Object{"local": name + " news", "shared": "public news", "cached": true}) {
			t.Fatalf("%s: %s %v", name, raw(value), err)
		}
	}
	if _, err := app.widgets.execute(ctx, widgetDataRequest{widgetID: "none"}); err == nil || errorValue(err).Code != "FEED_NOT_FOUND" {
		t.Fatal("cross-widget read", err)
	}
	if app.catalog.SourceCount() != 1 || len(app.catalog.Feeds()) != 1 {
		t.Fatal("private source in catalog", app.catalog.Feeds())
	}
	for _, id := range []string{"recent", "widget.first:recent"} {
		if _, err := app.Call(ctx, "actions.execute", Object{"name": "feed.load", "input": Object{"feedId": id}}); err == nil {
			t.Fatalf("publicly visible %s", id)
		}
	}
	first := filepath.Join(app.Config.Widgets, "first")
	write(first, "label.js", `export const label = "changed"`)
	result, err := app.widgets.execute(ctx, widgetDataRequest{widgetID: "first", trigger: "visible"})
	if err != nil || object(object(result)["data"])["local"] != "changed news" {
		t.Fatal("stale import", result, err)
	}
	for _, name := range []string{"source.json", "widget.json", "items.js", "label.js", "widget.js"} {
		if _, err := app.widgets.ViewFile("first", name); err == nil {
			t.Fatalf("served private file %s", name)
		}
	}
	write(first, "assets/view.js", "export {}")
	if err := os.Symlink(filepath.Join(first, "widget.js"), filepath.Join(first, "assets", "alias.js")); err == nil {
		if _, err := app.widgets.ViewFile("first", "assets/alias.js"); err == nil {
			t.Fatal("served backend through symlink")
		}
	}
	for _, name := range []string{"view.js", "assets/view.js"} {
		if _, err := app.widgets.ViewFile("first", name); err != nil {
			t.Fatal(err)
		}
	}
	board := app.workspace.readData().BoardOrder[0]
	created, err := app.Call(ctx, "actions.execute", Object{"name": "liveWidget.create", "input": Object{"boardId": board, "widgetId": "first", "size": Object{}}})
	if err != nil {
		t.Fatal(err)
	}
	placement := object(jsonValueForSchema(created))["liveWidgetId"]
	configure := func(metadata Object) error {
		_, err := app.Call(ctx, "actions.execute", Object{"name": "liveWidget.configure", "input": Object{"liveWidgetId": placement, "patch": Object{"metadata": metadata}}})
		return err
	}
	for _, key := range []string{"type", "presentation"} {
		if err := configure(Object{key: "ranking"}); err == nil {
			t.Fatalf("accepted placement metadata.%s", key)
		}
	}
	const icon = "https://example.org/icon.png"
	if err := configure(Object{"icon": icon}); err != nil {
		t.Fatal(err)
	}
	if saved := object(app.workspace.readData().LiveWidgets[text(placement)].Patch["metadata"]); saved["icon"] != icon {
		t.Fatal(saved)
	}
	snapshot, err := app.widgets.execute(ctx, widgetDataRequest{widgetID: "first", snapshot: true})
	if err != nil || canonical(snapshot) != canonical(result) {
		t.Fatalf("metadata edits invalidated the snapshot: %s, %v", raw(snapshot), err)
	}
	got, err := app.widgetInstanceCall(ctx, Object{"method": "instance.execute", "widgetId": "first", "liveWidgetId": placement, "name": "check", "input": Object{"feedId": "recent"}})
	if err != nil || got != "changed default" {
		t.Fatal(got, err)
	}
	if err := os.Remove(filepath.Join(first, "source.json")); err != nil {
		t.Fatal(err)
	}
	if _, err := app.widgets.execute(ctx, widgetDataRequest{widgetID: "first"}); err == nil {
		t.Fatal("removed private Feed remained callable")
	}
	write(first, "source.json", "{}")
	list, err := app.widgets.Validate("first")
	if err != nil || len(list) != 1 || list[0]["valid"] != false {
		t.Fatal("invalid private manifest passed validation", list, err)
	}
}

func TestPrivateFeedNetworkAndCacheIsolation(t *testing.T) {
	app := browserTestApp(t)
	ctx := t.Context()
	var requests atomic.Int32
	app.httpClient = &http.Client{Transport: requestRoundTripper(func(r *http.Request) (*http.Response, error) {
		requests.Add(1)
		return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(`[{"name":"Example","link":"https://example.org/one"}]`)), Request: r}, nil
	})}
	for _, id := range []string{"one", "two"} {
		dir := filepath.Join(app.Config.Widgets, id)
		for name, body := range map[string]string{
			"widget.json": `{"title":"Local","loader":{"type":"custom","load":"./index.ts#load"}}`,
			"index.ts":    `export async function load(_, {client}) {return (await client.actions.feed.load({feedId:"local"})).result.items}`,
			"source.json": `{"title":"Local","color":"blue","feeds":[{"id":"local","network":[{"host":"example.org"}],"loader":{"type":"json","url":"https://example.org/items","fields":{"title":"name","url":"link"}}}]}`,
		} {
			if err := writePrivateBytes(filepath.Join(dir, name), []byte(body)); err != nil {
				t.Fatal(err)
			}
		}
		for range 2 {
			if _, err := app.widgets.execute(ctx, widgetDataRequest{widgetID: id}); err != nil {
				t.Fatal(err)
			}
		}
	}
	if requests.Load() != 2 {
		t.Fatalf("expected one independent fetch per Widget, got %d", requests.Load())
	}
}

func TestPrivateFeedDoesNotInheritWidgetNetwork(t *testing.T) {
	app := browserTestApp(t)
	app.httpClient = &http.Client{Transport: requestRoundTripper(func(_ *http.Request) (*http.Response, error) {
		t.Error("private Feed inherited Widget network permissions")
		return nil, io.EOF
	})}
	dir := filepath.Join(app.Config.Widgets, "isolated")
	for name, body := range map[string]string{
		"widget.json": `{"title":"Isolated","network":[{"host":"example.org"}],"loader":{"type":"custom","load":"./index.js#load"}}`,
		"index.js":    `export async function load(_, {client}) {return client.actions.feed.load({feedId:"local"})}`,
		"source.json": `{"title":"Local","color":"blue","feeds":[{"id":"local","network":[],"loader":{"type":"custom","load":"./items.js#load"}}]}`,
		"items.js":    `export async function load(_, ctx){return ctx.fetch("https://example.org/items",{retry:0}).json()}`,
	} {
		if err := writePrivateBytes(filepath.Join(dir, name), []byte(body)); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := app.widgets.execute(t.Context(), widgetDataRequest{widgetID: "isolated"}); err == nil || !strings.Contains(err.Error(), "network rule") {
		t.Fatal(err)
	}
}
