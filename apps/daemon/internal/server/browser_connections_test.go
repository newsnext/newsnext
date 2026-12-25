package server

import (
	"context"
	"strings"
	"testing"
)

func TestSavedBrowserConnectionRelink(t *testing.T) {
	app, board := browserBindingApp(t)
	old := connectAccount(t, app, "original", "old")
	other := connectAccount(t, app, "personal", "other")
	card := bindingAction(t, app, "liveCard.create", Object{"boardId": board, "feedId": "accounts:home", "patch": Object{}, "browserConnectionId": old.ID})
	cardID := text(card["cardId"])
	before := app.workspace.Read().Data.LiveCards[cardID]
	call := func(method string, input Object, want string) {
		t.Helper()
		_, err := app.Call(t.Context(), "app."+method+"BrowserConnection", input)
		if err == nil && want != "" || err != nil && errorValue(err).Code != want {
			t.Fatalf("%s: got %v, want %s", method, err, want)
		}
	}
	call("rename", Object{"browserConnectionId": old.ID, "name": " Work "}, "")
	call("rename", Object{"browserConnectionId": other.ID, "name": "work"}, "BROWSER_NAME_TAKEN")
	call("remove", Object{"browserConnectionId": other.ID}, "BROWSER_CONFLICT")
	old.client.peer.Close()
	status := app.browsers.status()
	saved := object(array(status["browsers"])[0])
	if saved["id"] != old.ID || saved["name"] != "Work" || saved["connected"] != false || strings.Contains(string(raw(status)), "installation-") {
		t.Fatal("offline record lost or exposed installation ID", status)
	}
	call("remove", Object{"browserConnectionId": old.ID}, "BROWSER_DEFAULT")
	other.client.peer.Close()
	call("remove", Object{"browserConnectionId": other.ID}, "")
	if _, err := app.browsers.radarConnection(other); err == nil {
		t.Fatal("a removed profile produced an unbound Radar result")
	}
	call("remove", Object{"browserConnectionId": old.ID}, "BROWSER_IN_USE")
	fresh := connectAccount(t, app, "reinstalled", "new")
	if app.browsers.onlineContext("") != nil || app.browsers.onlineContext(old.ID) != nil {
		t.Fatal("auto-relinked")
	}
	call("relink", Object{"browserConnectionId": old.ID, "replacementId": fresh.ID}, "")
	if _, err := app.Action(t.Context(), "liveCard.configure", Object{"cardId": cardID, "browserConnectionId": fresh.ID, "patch": Object{}}); err == nil {
		t.Fatal("accepted removed connection")
	}
	if fresh.Context.Err() == nil {
		t.Fatal("old session survived relink")
	}
	config := app.workspace.browserSelection()
	if config.DefaultID != old.ID || len(config.Connections) != 1 || config.Connections[0].Name != "Work" || config.Connections[0].InstallationID != "installation-reinstalled" {
		t.Fatal(config)
	}
	connectTestBrowser(t, app, "reinstalled", func(context.Context, string, Object) (any, error) { return nil, nil })
	current := app.browsers.Capture("")
	if current.ID != old.ID || current.client == nil || current.Revision == old.Revision || app.browsers.Capture(fresh.ID).client != nil {
		t.Fatal("replacement did not reclaim saved identity")
	}
	if after := app.workspace.Read().Data.LiveCards[cardID]; before.HistoryScopeID != after.HistoryScopeID || after.BrowserConnectionID != old.ID {
		t.Fatal("lost card binding or history")
	}
	for _, method := range []string{"app.relinkBrowserConnection", "app.removeBrowserConnection", "app.renameBrowserConnection"} {
		if !requiresDesktopRPC(method, nil) {
			t.Fatal("unrestricted mutation", method)
		}
	}
}

func TestRadarRenameOnlyIssuingConnection(t *testing.T) {
	app := browserTestApp(t)
	first := connectAccount(t, app, "first", "one")
	second := connectAccount(t, app, "second", "two")
	manager := app.browsers
	meta, err := manager.radarConnection(second)
	if err != nil {
		t.Fatal(err)
	}
	grant := text(meta["renameTicket"])
	if grant == "" {
		t.Fatal("no rename grant")
	}
	if _, err = manager.rename(first.ID, "Wrong", grant); err == nil {
		t.Fatal("renamed another profile")
	}
	if _, err = manager.rename(second.ID, "Work", grant); err != nil {
		t.Fatal(err)
	}
	if manager.Capture("").ID != first.ID {
		t.Fatal("rename changed default")
	}
	second.client.peer.Close()
	connectAccount(t, app, "second", "new")
	if _, err = manager.rename(second.ID, "Expired", grant); err == nil {
		t.Fatal("old panel renamed new session")
	}
	if _, err = manager.radarConnection(second); err == nil {
		t.Fatal("stale Radar request")
	}
}
