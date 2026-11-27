package app

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/MoeForge/moego/json"
	"github.com/egoist/mygo/ui"
)

func TestNativeSettingsHTTPContract(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/rpc" || r.Header.Get("Authorization") != "Bearer desktop" || r.Header.Get("X-NewsNext-Client") != "web" {
			t.Error("native settings lost the HTTP session contract")
		}
		var input struct {
			Method string         `json:"method"`
			Params settingsObject `json:"params"`
		}
		if json.NewDecoder(r.Body).Decode(&input) != nil {
			t.Error("bad RPC payload")
		}
		if input.Method == "app.state" {
			w.Write([]byte(`{"result":{"revision":7}}`))
		} else {
			w.Write([]byte(`{"error":{"message":"Read only"}}`))
		}
	}))
	defer server.Close()
	rpc := nativeRPC{server.URL, "desktop"}
	var state settingsSnapshot
	if err := rpc.call(context.Background(), "app.state", settingsObject{}, &state); err != nil || state.Revision != 7 {
		t.Fatal(state, err)
	}
	if err := rpc.call(context.Background(), "app.patchSettings", settingsObject{}, nil); err == nil || err.Error() != "Read only" {
		t.Fatal("RPC errors were swallowed", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := rpc.call(ctx, "app.state", settingsObject{}, nil); err == nil {
		t.Fatal("closed settings session kept sending requests")
	}
}

func TestNativeSettingsShareShellSnapshotAndPreserveDrafts(t *testing.T) {
	previous := applySettingsAppearance
	defer func() { applySettingsAppearance = previous }()
	applySettingsAppearance = func(settingsSnapshot) {}
	a := settingsTest(t)
	a.connections = &nativeConnectionsSession{rpc: nativeRPC{"http://127.0.0.1", "desktop"}}
	a.settings = &nativeSettings{app: a, ctx: context.Background()}
	var initial settingsSnapshot
	initial.Revision = 4
	initial.Data.BoardOrder = []string{"first"}
	initial.Settings.Desktop.Zoom = 1
	initial.Settings.Appearance.AppIconColor = "purple"
	initial.Settings.General.FeedIcon.Template = "original"
	if !a.receiveNativeSettings(initial, false) || !a.settings.loaded || a.settings.rpc != a.connections.rpc {
		t.Fatal("window did not consume the shell's confirmed state and session")
	}
	a.settings.template = "unsaved template"
	delta := initial
	delta.Revision = 5
	delta.Data.BoardOrder = nil
	delta.Settings.Desktop.Zoom = 1.2
	if !a.receiveNativeSettings(delta, true) || a.zoom != 1.2 || len(a.settings.snapshot.Data.BoardOrder) != 1 || a.settings.template != "unsaved template" {
		t.Fatal("settings delta lost Board data, shared preferences or the window draft")
	}
	gap := delta
	gap.Revision = 7
	gap.Settings.Desktop.Zoom = 2
	if a.receiveNativeSettings(gap, true) || a.zoom != 1.2 || a.connections.snapshot.Revision != 5 {
		t.Fatal("delta advanced across a missed Board revision")
	}
	gap.Data.BoardOrder = []string{"second"}
	if !a.receiveNativeSettings(gap, false) || a.settings.snapshot.Data.BoardOrder[0] != "second" || a.zoom != 2 {
		t.Fatal("full recovery snapshot did not update the shared owner and window")
	}
	a.receiveNativeSettings(initial, false)
	if a.connections.snapshot.Revision != 7 || a.settings.snapshot.Revision != 7 {
		t.Fatal("an older read replaced the confirmed snapshot")
	}
}
func TestNativeShortcutEncoding(t *testing.T) {
	for _, test := range []struct {
		key  ui.Key
		mods ui.Modifiers
		want string
	}{
		{ui.KeyK, ui.Cmd, "Mod+K"}, {ui.KeySpace, 0, "Space"}, {ui.KeyLeft, ui.Shift, "Shift+ArrowLeft"}, {ui.KeyF8, ui.Alt, "Alt+F8"}, {ui.KeyUnknown, ui.Ctrl, ""},
	} {
		if got := settingsChord(test.key, test.mods); got != test.want {
			t.Fatalf("got %q, want %q", got, test.want)
		}
	}
}

func TestNativeSettingsNavigationWithoutWebPage(t *testing.T) {
	a := settingsTest(t)
	s := &nativeSettings{app: a, loaded: true, feedsLoaded: true, exportSettings: true, exportBoards: true}
	a.settings = s
	if err := json.Unmarshal([]byte(`{"revision":1,"data":{"boardOrder":[],"boards":{}},"settings":{"appearance":{"localePreference":"system","themeMode":"system","fontFamily":"","fontSize":16},"general":{"linkOpening":"peek","feedIcon":{"source":"faviconIm","template":""}},"shortcuts":{"search":"Mod+K","toggleNextLayer":"Space"}}}`), &s.snapshot); err != nil {
		t.Fatal(err)
	}
	tester := ui.NewTester(s.view, 760, 560)
	if !tester.HasText(settingsText("language")) {
		t.Fatal("native general settings did not render")
	}
	for _, tab := range []struct{ id, content string }{{"notifications", "collectionFailedTitle"}, {"appearance", "appIcon"}, {"shortcuts", "keyboardShortcutsDescription"}, {"sources", "searchFeeds"}, {"connections", "webAccessEnabled"}, {"data", "importExport"}, {"about", "appTagline"}, {"general", "language"}} {
		if err := tester.Click(settingsText(tab.id)); err != nil {
			t.Fatal(err)
		}
		tester.Frame()
		if a.settingsTab != tab.id || !tester.HasText(settingsText(tab.content)) {
			t.Fatalf("native navigation did not show %s", tab.id)
		}
	}
	if a.window != nil || a.settingsWindow != nil {
		t.Fatal("headless settings unexpectedly required a WebView")
	}
}
