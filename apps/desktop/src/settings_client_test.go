package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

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
	rpc := settingsRPC{server.URL, "desktop"}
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
	for _, tab := range []struct{ id, content string }{{"appearance", "appIcon"}, {"sources", "searchFeeds"}, {"connections", "webAccessEnabled"}, {"data", "importExport"}, {"general", "language"}} {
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

func TestNativeSettingsRefreshAdoptsConnectionsTogetherWithState(t *testing.T) {
	var generation atomic.Int64
	generation.Store(1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var input struct {
			Method string `json:"method"`
		}
		if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
			t.Error(err)
			return
		}
		var result any
		switch input.Method {
		case "app.state":
			result = settingsObject{"revision": generation.Load()}
		case "app.webAccess":
			result = settingsObject{"port": 7000 + generation.Load()}
		case "app.connection":
			result = settingsObject{"selectedBrowserId": fmt.Sprint(generation.Load())}
		default:
			t.Errorf("unexpected settings read: %s", input.Method)
		}
		json.NewEncoder(w).Encode(settingsObject{"result": result})
	}))
	defer server.Close()
	rpc := settingsRPC{server.URL, "desktop"}
	first, err := rpc.read(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	generation.Store(2)
	next, err := rpc.read(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if first.web.Port != 7001 || first.browsers.Selected != "1" || next.state.Revision != 2 || next.web.Port != 7002 || next.browsers.Selected != "2" {
		t.Fatal("reconnect left stale Web or browser settings")
	}
}
