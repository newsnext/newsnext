package app

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/MoeForge/moego/json"
	"github.com/egoist/mygo/ui"
	"newsnext/desktop/internal/app/locales"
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
	var appearances []struct{ locale, mode string }
	applySettingsAppearance = func(state settingsSnapshot) {
		value := state.Settings.Appearance
		appearances = append(appearances, struct{ locale, mode string }{value.LocalePreference, value.ThemeMode})
	}
	a := settingsTest(t)
	a.connections = &nativeConnectionsSession{rpc: nativeRPC{"http://127.0.0.1", "desktop"}}
	var initial settingsSnapshot
	initial.Revision = 4
	initial.Data.BoardOrder = []string{"first"}
	initial.Settings.Appearance.AppIconColor = "purple"
	initial.Settings.Appearance.LocalePreference = "en"
	initial.Settings.Appearance.ThemeMode = "light"
	initial.Settings.General.FeedIcon.Template = "original"
	if !a.receiveNativeSettings(initial, false) || a.settings != nil || len(appearances) != 1 || (appearances[0].locale != "en" || appearances[0].mode != "light") || a.selectedIconColor() != "purple" {
		t.Fatal("the native shell did not apply confirmed appearance without a window")
	}
	a.settings = newNativeSettings(a)
	a.settings.ctx = context.Background()
	if a.settings.template.Peek() != "original" {
		t.Fatal("the settings window did not open with the confirmed template")
	}
	a.settings.template.Set("unsaved template")
	delta := initial
	delta.Revision = 5
	delta.Data.BoardOrder = nil
	delta.Settings.Appearance.AppIconColor = "blue"
	delta.Settings.Appearance.ThemeMode = "dark"
	if !a.receiveNativeSettings(delta, true) || len(a.settingsSnapshot.Peek().Data.BoardOrder) != 1 || a.settings.template.Peek() != "unsaved template" {
		t.Fatal("settings delta lost Board data, shared preferences or the window draft")
	}
	gap := delta
	gap.Revision = 7
	gap.Settings.Appearance.LocalePreference = "zh-CN"
	if a.receiveNativeSettings(gap, true) || a.settingsSnapshot.Peek().Revision != 5 {
		t.Fatal("delta advanced across a missed Board revision")
	}
	gap.Data.BoardOrder = []string{"second"}
	if !a.receiveNativeSettings(gap, false) || a.settingsSnapshot.Peek().Data.BoardOrder[0] != "second" {
		t.Fatal("full recovery snapshot did not update the shared owner and window")
	}
	a.receiveNativeSettings(initial, false)
	if a.settingsSnapshot.Peek().Revision != 7 || a.selectedIconColor() != "blue" || len(appearances) != 3 || appearances[1].mode != "dark" || appearances[2].locale != "zh-CN" {
		t.Fatal("an older read replaced the confirmed native settings")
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

func TestNativeSettingsNavigation(t *testing.T) {
	a := settingsTest(t)
	s := newNativeSettings(a)
	s.app.settingsLoaded.Set(true)

	a.settings = s
	var state settingsSnapshot
	if err := json.Unmarshal([]byte(`{"revision":1,"data":{"boardOrder":[],"boards":{}},"settings":{"appearance":{"localePreference":"system","themeMode":"system","fontFamily":"","fontSize":16},"general":{"feedIcon":{"source":"faviconIm","template":""}},"shortcuts":{"search":"Mod+K","toggleNextLayer":"Space"}}}`), &state); err != nil {
		t.Fatal(err)
	}
	s.app.settingsSnapshot.Set(state)
	tester := ui.NewTester(s.view, 760, 560)
	t.Cleanup(tester.Close)
	if !tester.HasText(settingsText("language")) {
		t.Fatal("native general settings did not render")
	}
	for _, tab := range []struct {
		id      string
		content []string
	}{
		{"appearance", []string{"appIcon", "typography"}},
		{"shortcuts", []string{"keyboardShortcutsDescription"}},
		{"webAccess", []string{"webAccessEnabled", "webPort"}},
		{"browser", []string{"browsers", "installExtension", "detectedBrowsers"}},
		{"data", []string{"manualTransfer", "configurationFolder", "clearData"}},
		{"developer", []string{"commandLineTool", "consoleTitle", "logs", "networkProxy", "proxyMode"}},
		{"about", []string{"appTagline"}},
		{"general", []string{"language", "collectionFailedTitle", "timelineScrollAnchoring", "rememberBoardScrollPosition"}},
	} {
		if err := tester.Click(settingsText(tab.id)); err != nil {
			t.Fatal(err)
		}
		tester.Frame()
		if tab.id == "browser" {
			for _, name := range []string{"Chrome", "Firefox", "Edge"} {
				if !tester.HasText(name) {
					t.Fatalf("missing extension store %s", name)
				}
			}
		}
		for id, key := range map[string]string{"webAccess": "webAccessEnabled", "developer": "proxyMode", "browser": "browsers"} {
			if tab.id != id && tester.HasText(settingsText(key)) {
				t.Fatalf("%s leaked into %s", key, tab.id)
			}
		}
		if tab.id == "developer" && tester.HasText(settingsText("configurationFolder")) {
			t.Fatal("configuration folder duplicated on Advanced tab")
		}
		for _, key := range tab.content {
			if a.settingsTab != tab.id || !tester.HasText(settingsText(key)) {
				t.Fatalf("native navigation did not show %s on %s", key, tab.id)
			}
		}
	}
	tester.SetLocale("zh-Hans")
	defer tester.SetLocale("")
	if !tester.HasText(locales.Catalog.Format("zh-Hans", "language", nil)) || a.settingsTab != "general" {
		t.Fatal("changing language did not update the active native settings tab")
	}

	if untracked := tester.Untracked(); len(untracked) > 0 {
		t.Errorf("untracked reads: %v", untracked)
	}
	if writes := tester.OwnedWrites(); len(writes) > 0 {
		t.Errorf("writes during reactive computation: %v", writes)
	}
	if effects := tester.StaticEffects(); len(effects) > 0 {
		t.Errorf("effects without dependencies: %v", effects)
	}

}
