package server

import (
	"path/filepath"
	"testing"

	"newsnext/server/internal/script"
)

func TestWidgetInstanceActionsStorageAndIsolation(t *testing.T) {
	app, dir := widgetTestServer(t, dataWidget(Object{}))
	app.workspace = workspaceTestServer(t).workspace
	resources, err := filepath.Abs("../../dist")
	if err != nil {
		t.Fatal(err)
	}
	app.engine = script.New(resources)
	t.Cleanup(app.engine.Close)
	manifest := Object{"title": "Notes", "params": Object{"cards": Object{"type": "liveCards", "title": "Cards", "default": Object{"type": "board"}}}, "actions": Object{"save": "./app.ts#save", "abort": "./app.ts#abort", "blocked": "./app.ts#blocked"}, "view": Object{"entry": "index.html"}}
	if err := writePrivate(filepath.Join(dir, "widget.json"), manifest); err != nil {
		t.Fatal(err)
	}
	for file, body := range map[string]string{"index.html": "<p>Notes</p>", "app.ts": `
 export async function save(input,ctx) {
 await ctx.storage.set("note",input)
 return [ctx.widgetId,ctx.liveWidgetId,ctx.params.cards,await ctx.storage.get("note")]
 }
 export async function abort(_,ctx){await ctx.storage.delete("note");throw new Error("abort")}
 export async function blocked(_,ctx){return ctx.client.actions.board.create({name:"forbidden"})}
 `} {
		if err := writePrivateBytes(filepath.Join(dir, file), []byte(body)); err != nil {
			t.Fatal(err)
		}
	}
	mutate := func(name string, input Object) Object {
		value, err := app.workspace.Mutate(t.Context(), func(state *State) (any, error) {
			input["boardId"] = state.Data.BoardOrder[0]
			return mutateData(&state.Data, name, input, nil)
		})
		if err != nil {
			t.Fatal(err)
		}
		return object(value)
	}
	create := func() string { return text(mutate("liveWidget.create", Object{"widgetId": "example"})["liveWidgetId"]) }
	a, b := create(), create()
	if current := app.workspace.Read().Data.LiveWidgets[a]; current.CreatedAt == 0 {
		t.Fatal(current)
	}
	for _, key := range []string{"", "__proto__", "constructor"} {
		if _, err := app.widgetCall(t.Context(), Object{"method": "instance.set", "widgetId": "example", "liveWidgetId": a, "key": key, "value": 1}); err == nil {
			t.Fatal("invalid storage key", key)
		}
	}
	if !emptyWidgetSearch(Object{"method": "history.search", "cardIds": []any{}}) || emptyWidgetSearch(Object{"method": "history.search"}) {
		t.Fatal("empty selection must be distinct from global search")
	}
	call := func(instance, method, name string) (any, error) {
		return app.widgetInstanceCall(t.Context(), Object{"widgetId": "example", "liveWidgetId": instance, "method": "instance." + method, "key": "note", "name": name, "input": "hello"})
	}
	result, err := call(a, "execute", "save")
	if err != nil || canonical(result) != canonical([]any{"example", a, []string{}, "hello"}) {
		t.Fatalf("save: %v %v", result, err)
	}
	for _, action := range []string{"abort", "blocked", "./app.ts#save"} {
		if _, err := call(a, "execute", action); err == nil {
			t.Fatalf("allowed %s", action)
		}
	}
	if len(app.workspace.Read().Data.BoardOrder) != 1 {
		t.Fatal("unexpected mutation")
	}
	if value, err := call(a, "get", ""); err != nil || value != "hello" {
		t.Fatal(value, err)
	}
	if value, err := call(b, "get", ""); err != nil || value != nil {
		t.Fatal(value, err)
	}
	if _, _, _, err := app.workspace.widgetValues(a, "other"); err == nil {
		t.Fatal("definition mismatch")
	}
	widget, values, rev, err := app.workspace.widgetValues(a, "example")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := call(a, "delete", ""); err != nil {
		t.Fatal(err)
	}
	if err := app.workspace.saveWidgetValues(t.Context(), a, widget, rev, values, nil); err == nil {
		t.Fatal("stale write")
	}
	if _, err := call(a, "execute", "save"); err != nil {
		t.Fatal(err)
	}
	mutate("liveWidget.delete", Object{"liveWidgetId": a})
	var count int
	if err := app.workspace.db.QueryRow("SELECT COUNT(*) FROM widget_storage").Scan(&count); err != nil || count != 0 {
		t.Fatal(count, err)
	}
}

func TestWidgetCardParameters(t *testing.T) {
	def := func() Object { return Object{"type": "liveCards", "default": Object{"type": "board"}} }
	manifest := Object{"params": Object{"cards": def(), "other": def(), "none": def()}}
	params, err := resolveWidgetParams(t.Context(), manifest, Object{"other": Object{"type": "cards", "cardIds": []string{"a", "outside"}}, "none": Object{"type": "cards", "cardIds": []string{}}}, []string{"b", "a"})
	if err != nil || canonical(params) != canonical(Object{"cards": []string{"a", "b"}, "other": []string{"a"}, "none": []string{}}) {
		t.Fatal(params, err)
	}
}

func TestWidgetParamResetPreservesCardSelection(t *testing.T) {
	data := ApplicationData{LiveWidgets: map[string]Widget{"placement": {WidgetID: "example"}}}
	selection := Object{"type": "cards", "cardIds": []any{"one"}}
	for _, patch := range []Object{{"cards": selection, "language": "en", "limit": 5}, {"language": nil, "limit": nil}} {
		if _, err := mutateData(&data, "liveWidget.configure", Object{"liveWidgetId": "placement", "patch": Object{"params": patch}}, nil); err != nil {
			t.Fatal(err)
		}
	}
	if got := data.LiveWidgets["placement"].Patch["params"]; canonical(got) != canonical(Object{"cards": selection}) {
		t.Fatal(got)
	}
}
