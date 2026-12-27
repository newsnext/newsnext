package server

import (
	"context"
	"fmt"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func browserBindingApp(t *testing.T) (*Server, string) {
	t.Helper()
	app := browserTestApp(t)
	const source = `{"title":"Accounts","color":"blue","feeds":[{
  "id":"home","network":[{"host":"example.test","transport":"extension.fetch"}],
  "imageProxy":[{"host":"example.test","transport":"extension.fetch"}],
  "radar":[{"id":"home","match":{"hosts":["example.test"]}}],
  "loader":{"type":"json","url":"https://example.test/private","fields":{"title":"title","url":"url"}}
 }]}`
	if err := writePrivateBytes(filepath.Join(app.Config.Sources, "accounts.json"), []byte(source)); err != nil {
		t.Fatal(err)
	}
	if err := app.catalog.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	board := app.workspace.Read().Data.BoardOrder[0]
	bindingAction(t, app, "board.update", Object{"boardId": board, "autoCollection": Object{"enabled": false, "intervalMs": 60000}})
	return app, board
}

func connectAccount(t *testing.T, app *Server, id, account string) *BrowserLease {
	t.Helper()
	connectTestBrowser(t, app, id, func(_ context.Context, name string, input Object) (any, error) {
		if name != "browser.fetch" {
			return nil, fmt.Errorf("unexpected operation %s", name)
		}
		address := text(input["url"])
		if strings.HasSuffix(address, ".png") {
			response := testHTTPResponse(address, 200, []byte(account))
			response.Header.Set("Content-Type", "image/png")
			return response, nil
		}
		return testHTTPResponse(address, 200, []byte(fmt.Sprintf(`[{"title":"%s","url":"https://example.test/%s"}]`, account, account))), nil
	})
	return app.browsers.Capture(id)
}

func bindingAction(t *testing.T, app *Server, name string, input Object) Object {
	t.Helper()
	result, err := app.Action(t.Context(), name, input)
	if err != nil {
		t.Fatalf("%s: %v", name, err)
	}
	return object(result)
}

func TestRadarBrowserBindingAndCollection(t *testing.T) {
	app, board := browserBindingApp(t)
	ctx := t.Context()
	first := connectAccount(t, app, "first", "personal")
	second := connectAccount(t, app, "second", "work")
	create := func(browser string) string {
		t.Helper()
		result, err := app.radar(ctx, Object{"url": "https://example.test/"}, app.browsers.Capture(browser))
		if err != nil || len(array(result)) != 1 {
			t.Fatalf("Radar: %v %s", err, raw(result))
		}
		item := object(array(result)[0])
		if item["browserConnectionId"] != browser {
			t.Fatalf("Radar lost source browser: %v", item)
		}
		response := bindingAction(t, app, "liveCard.create", Object{"boardId": board, "feedId": item["feedId"], "patch": item["patch"], "browserConnectionId": item["browserConnectionId"]})
		if object(response["liveCard"])["browserConnectionId"] != browser {
			t.Fatal(response)
		}
		return text(response["cardId"])
	}
	a, b := create("first"), create("second")
	preview, err := app.Action(ctx, "feed.load", Object{"feedId": "accounts:home", "browserConnectionId": "second"})
	if err != nil || !strings.Contains(string(raw(preview)), "https://example.test/work") {
		t.Fatal(preview, err)
	}
	for _, test := range []struct{ card, browser, account string }{{a, "first", "personal"}, {b, "second", "work"}} {
		state := bindingAction(t, app, "liveCard.load", Object{"cardId": test.card})
		if !strings.Contains(string(raw(state["content"])), "https://example.test/"+test.account) || !strings.Contains(text(state["inputKey"]), test.browser) {
			t.Fatal(state)
		}
		image, _, err := app.loadImage(ctx, "https://example.test/icon.png", "accounts:home", test.browser)
		if err != nil || string(image.body) != test.account {
			t.Fatal("image", string(image.body), err)
		}
	}
	if _, err := app.browsers.Select("second"); err != nil {
		t.Fatal(err)
	}
	if first.Context.Err() != nil || app.browsers.Assert(first) != nil || app.browsers.Assert(second) != nil {
		t.Fatal("default change invalidated an explicit binding")
	}
	if state := bindingAction(t, app, "liveCard.load", Object{"cardId": a}); !strings.Contains(string(raw(state["content"])), "https://example.test/personal") {
		t.Fatal("Radar card followed a default change", state)
	}
	second.client.peer.Close()
	if _, err := app.browsers.Select("first"); err != nil {
		t.Fatal(err)
	}
	if _, err := app.loadCard(ctx, b); err == nil || errorValue(err).Code != "BROWSER_DISCONNECTED" {
		t.Fatal("offline binding used another browser", err)
	}
	bindingAction(t, app, "board.update", Object{"boardId": board, "autoCollection": Object{"enabled": true, "intervalMs": 60000}})
	status, err := app.collection.Status(ctx)
	if err != nil {
		t.Fatal(err)
	}
	streams := array(object(status)["streams"])
	if len(streams) != 2 {
		t.Fatalf("merged browser streams: %s", raw(status))
	}
	for _, entry := range streams {
		stream := object(entry)
		if (stringArray(stream["cardIds"])[0] == b) != (stream["activity"] == "paused") {
			t.Fatalf("wrong pause state: %s", raw(status))
		}
	}
	events, unsubscribe := app.Subscribe()
	defer unsubscribe()
	replacement := connectAccount(t, app, "second", "new-work")
	if app.browsers.Assert(second) == nil || replacement.Revision == second.Revision {
		t.Fatal("old session still valid")
	}
	deadline := time.After(5 * time.Second)
	for {
		select {
		case event := <-events:
			if event.Name == "liveCard.changed" && object(event.Payload)["cardId"] == b {
				if !strings.Contains(string(raw(event.Payload)), "https://example.test/new-work") {
					t.Fatal("stale result", event)
				}
				return
			}
		case <-deadline:
			t.Fatal("non-default browser did not resume collection")
		}
	}
}

func TestCardBrowserSwitchReusesOnlyMatchingSnapshots(t *testing.T) {
	app, board := browserBindingApp(t)
	connectAccount(t, app, "first", "personal")
	connectAccount(t, app, "second", "work")
	create := func() string {
		return text(bindingAction(t, app, "liveCard.create", Object{"boardId": board, "feedId": "accounts:home", "patch": Object{}, "browserConnectionId": "first"})["cardId"])
	}
	card, other := create(), create()
	load := func(want string) {
		t.Helper()
		state := bindingAction(t, app, "liveCard.load", Object{"cardId": card})
		if !strings.Contains(string(raw(state["content"])), "https://example.test/"+want) {
			t.Fatalf("wanted %s, got %s", want, raw(state["content"]))
		}
	}
	load("personal")
	bindingAction(t, app, "liveCard.configure", Object{"cardId": card, "browserConnectionId": "second", "patch": Object{}})
	load("work")
	status, err := app.collection.Status(t.Context())
	if err != nil || len(array(object(status)["streams"])) != 2 {
		t.Fatalf("cards %s and %s share history but need separate collection: %v %s", card, other, err, raw(status))
	}
	// The first browser's cached response predates the second browser's projection.
	bindingAction(t, app, "liveCard.configure", Object{"cardId": card, "browserConnectionId": "first", "patch": Object{}})
	load("personal")
}

func TestCardBrowserSwitchRejectsOldLoad(t *testing.T) {
	app, board := browserBindingApp(t)
	connectAccount(t, app, "first", "personal")
	started, release := make(chan struct{}), make(chan struct{})
	connectTestBrowser(t, app, "second", func(ctx context.Context, _ string, input Object) (any, error) {
		close(started)
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-release:
		}
		return testHTTPResponse(text(input["url"]), 200, []byte(`[{"title":"Stale","url":"https://example.test/stale"}]`)), nil
	})
	created := bindingAction(t, app, "liveCard.create", Object{"boardId": board, "feedId": "accounts:home", "patch": Object{}, "browserConnectionId": "second"})
	card := text(created["cardId"])
	done := make(chan error, 1)
	go func() { _, err := app.loadCard(t.Context(), card); done <- err }()
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("load not started")
	}
	changed := bindingAction(t, app, "liveCard.configure", Object{"cardId": card, "browserConnectionId": nil, "patch": Object{}})
	close(release)
	if err := <-done; err == nil || errorValue(err).Code != "ABORTED" {
		t.Fatal("stale browser result committed", err)
	}
	if changed["browserConnectionId"] != nil || changed["historyScopeId"] != object(created["liveCard"])["historyScopeId"] {
		t.Fatal(changed)
	}
	if state := bindingAction(t, app, "liveCard.load", Object{"cardId": card}); !strings.Contains(string(raw(state)), "https://example.test/personal") {
		t.Fatal(state)
	}
}

func writeBindingWidget(t *testing.T, app *Server, widgetID, manifest, loader string) string {
	t.Helper()
	dir := filepath.Join(app.Config.Widgets, widgetID)
	for name, body := range map[string]string{"widget.json": manifest, "index.html": "<html></html>", "widget.js": loader} {
		if err := writePrivateBytes(filepath.Join(dir, name), []byte(body)); err != nil {
			t.Fatal(err)
		}
	}
	return dir
}

func TestWidgetBrowserPermissionFromNestedFeed(t *testing.T) {
	app, _ := browserBindingApp(t)
	dir := writeBindingWidget(t, app, "nested",
		`{"title":"Nested","loader":{"type":"custom","load":"./widget.js#load"},"view":{"entry":"index.html"}}`,
		`export const load = (_, {client}) => client.actions.feed.load({feedId:"accounts:home"})`)
	check := func(want bool) {
		t.Helper()
		if err := app.widgets.Refresh(t.Context()); err != nil {
			t.Fatal(err)
		}
		entries := app.widgets.Entries()
		if len(entries) != 1 || (entries[0]["usesBrowser"] == true) != want {
			t.Fatalf("wanted usesBrowser=%t, got %v", want, entries)
		}
	}
	check(false)
	if _, err := app.widgets.execute(t.Context(), widgetDataRequest{widgetID: "nested"}); err == nil {
		t.Fatal("expected an offline browser error")
	}
	check(true)
	if err := writePrivateBytes(filepath.Join(dir, "widget.js"), []byte("export const load = () => ({})")); err != nil {
		t.Fatal(err)
	}
	check(false)
}

func TestLiveWidgetBrowserBinding(t *testing.T) {
	app, board := browserBindingApp(t)
	writeBindingWidget(t, app, "accounts",
		`{"title":"Accounts","network":[{"host":"widget.test","transport":"extension.fetch"}],"params":{"label":{"type":"text","title":"Label","default":"default"}},"loader":{"type":"custom","load":"./widget.js#load"},"view":{"entry":"index.html"},"actions":{"check":"./widget.js#load"},"on":{"visible":{"interval":"5m"},"schedule":[{"cron":"0 9 * * *","timezone":"Asia/Shanghai"}]}}`,
		`export async function load(input, {client,fetch}) {
   const response = await client.actions.feed.load({feedId:"accounts:home",browserConnectionId:"first"})
   const profile = await fetch("https://widget.test/profile").json()
   if (profile[0].title !== response.result.items[0].value.title[0]) throw new Error("Different browser sessions")
   return {account:profile[0].title,label:input?.label}
  }`)
	if _, err := app.Call(t.Context(), "catalog.reload", Object{}); err != nil {
		t.Fatal(err)
	}
	connectAccount(t, app, "first", "personal")
	connectAccount(t, app, "second", "work")
	create := func(browser string) string {
		return text(bindingAction(t, app, "liveWidget.create", Object{"boardId": board, "browserConnectionId": browser, "widgetId": "accounts", "size": Object{}})["liveWidgetId"])
	}
	a, b := create("first"), create("second")
	if entries := app.widgets.Entries(); len(entries) != 1 || entries[0]["usesBrowser"] != true {
		t.Fatal("Widget omitted declared extension permissions", entries)
	}
	if targets := app.widgets.targets(); len(targets) != 2 || targets[0].connectionID == targets[1].connectionID {
		t.Fatalf("shared schedule: %+v", targets)
	}
	for _, test := range []struct{ id, want string }{{a, "personal"}, {b, "work"}, {a, "personal"}} {
		for _, method := range []string{"liveWidget.load", "liveWidget.readSnapshot"} {
			result := bindingAction(t, app, method, Object{"liveWidgetId": test.id})
			if object(result["data"])["account"] != test.want {
				t.Fatalf("%s: %v", method, result)
			}
		}
	}
	value, err := app.widgetInstanceCall(t.Context(), Object{"widgetId": "accounts", "liveWidgetId": b, "method": "instance.execute", "name": "check"})
	if err != nil || object(value)["account"] != "work" {
		t.Fatal(value, err)
	}
	for _, method := range []string{"widgets.data", "widgets.readSnapshot"} {
		frame, err := app.widgetCall(t.Context(), Object{"version": 1, "widgetId": "accounts", "liveWidgetId": b, "method": method, "params": Object{"label": "frame"}})
		if err != nil || !strings.Contains(string(raw(frame)), "work") || !strings.Contains(string(raw(frame)), "frame") {
			t.Fatal(method, frame, err)
		}
		if method == "widgets.data" {
			if err := app.maintainCacheEntries(t.Context(), now()+1); err != nil {
				t.Fatal(err)
			}
		}
	}
	bindingAction(t, app, "liveWidget.configure", Object{"liveWidgetId": b, "browserConnectionId": nil, "patch": Object{}})
	load := func(want string) {
		result := bindingAction(t, app, "liveWidget.load", Object{"liveWidgetId": b, "trigger": "visible"})
		if object(result["data"])["account"] != want {
			t.Fatal("wrong default browser", result)
		}
	}
	load("personal")
	if _, err := app.browsers.Select("second"); err != nil {
		t.Fatal(err)
	}
	load("work")
}
