package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/egoist/mygo"
	"newsnext/desktop/src/internal/protocol"
	"newsnext/desktop/src/locales"
)

func TestBrowserTrayConnectionStates(t *testing.T) {
	a := &desktopApp{backendState: "ready"}
	if a.browserStatus() != locales.BrowserExtensionStatus(locales.BrowserChecking()) {
		t.Fatal("unread status was shown as disconnected")
	}
	s := &nativeConnectionsSession{browserLoaded: true, browsers: browserConnections{Selected: "chrome-1", Browsers: []browserConnection{
		{ID: "chrome-1", Browser: "chrome", Connected: true},
		{ID: "chrome-2", Browser: "chrome", Connected: true},
		{ID: "edge-1", Browser: "edge"},
	}}}
	a.connections = s
	menu := a.browserMenuItem()
	if !strings.Contains(menu.Label, "Chrome · chrome-1 · "+locales.BrowserConnected()) {
		t.Fatalf("current browser status is unclear: %s", menu.Label)
	}
	first, second, disconnected := menu.Submenu[0], menu.Submenu[1], menu.Submenu[2]
	if first.Type != mygo.MenuItemRadio || !first.Checked || second.Checked || second.Disabled || !disconnected.Disabled || !strings.Contains(second.Label, "chrome-2") {
		t.Fatal("selection, duplicate installations or disconnected entries are incorrect")
	}
	s.browsers.Readonly = true
	a.selectBrowser("chrome-2")
	if !a.browserMenuItem().Submenu[1].Disabled {
		t.Fatal("read-only selection remained actionable")
	}
	s.browsers.Readonly, s.browserBusy = false, true
	a.selectBrowser("chrome-2")
	if !a.browserMenuItem().Submenu[1].Disabled {
		t.Fatal("selection remained actionable during a pending write")
	}
	s.browsers.Browsers[0].Connected = false
	if !strings.Contains(a.browserStatus(), locales.BrowserDisconnected()) {
		t.Fatal("remembered disconnected selection was shown as connected")
	}
	s.browserBusy = false
	a.selectBrowser("edge-1")
	a.backendState = "failed"
	a.selectBrowser("chrome-2")
	if a.browserStatus() != locales.BrowserExtensionStatus(locales.BrowserServerUnavailable()) || len(a.browserMenuItem().Submenu) != 1 {
		t.Fatal("stopped server retained actionable browser state")
	}
	a.backendState, s.browserLoaded, s.browserBusy = "ready", true, false
	s.browsers = browserConnections{}
	if a.browserMenuItem().Submenu[0].Label != locales.NoConnectedBrowsers() {
		t.Fatal("empty connections lost their explanation")
	}
}

type browserControlWriter struct {
	b       *backend
	connect func() protocol.Connection
}

func (w browserControlWriter) Write(data []byte) (int, error) {
	var request protocol.Message
	if err := json.Unmarshal(data, &request); err != nil {
		return 0, err
	}
	connection := w.connect()
	w.b.mu.Lock()
	response := w.b.pending[request.ID]
	w.b.mu.Unlock()
	response <- protocol.Message{Kind: "response", ID: request.ID, Connection: &connection}
	return len(data), nil
}
func (browserControlWriter) Close() error { return nil }

func waitBrowser(t *testing.T, a *desktopApp, condition func(*nativeConnectionsSession) bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		var matched bool
		appMain(func() { matched = condition(a.connections) })
		if matched {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatal("browser state did not settle")
}

func TestBrowserSessionTracksEventsSelectionAndListenerRecoveryWithoutWindows(t *testing.T) {
	previousAppearance := applySettingsAppearance
	defer func() { applySettingsAppearance = previousAppearance }()
	applySettingsAppearance = func(settingsSnapshot) {}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var mu sync.Mutex
	status := browserConnections{Selected: "one", Browsers: []browserConnection{
		{ID: "one", Browser: "chrome", Connected: true},
		{ID: "two", Browser: "edge", Connected: true},
	}}
	web := webAccessSettings{Enabled: true, Port: 7332, LAN: true, LocalAddress: "http://127.0.0.1:7332"}
	events := make(chan string, 16)
	selected := make(chan string, 4)
	release := make(chan struct{}, 4)
	releaseWeb := make(chan struct{}, 4)
	var reject atomic.Bool
	var rejectWeb atomic.Bool
	var writes, streams, stateReads atomic.Int32
	var webWrites atomic.Int32
	handler := func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer desktop" || r.Header.Get("X-NewsNext-Client") != "web" {
			t.Error("browser state lost the owned desktop HTTP contract")
		}
		if r.URL.Path == "/api/events" {
			streams.Add(1)
			fmt.Fprint(w, ": connected\n\n")
			w.(http.Flusher).Flush()
			for {
				select {
				case name := <-events:
					if name == "close" {
						return
					}
					fmt.Fprintf(w, "data: {\"name\":%q,\"payload\":{}}\n\n", name)
					w.(http.Flusher).Flush()
				case <-r.Context().Done():
					return
				}
			}
		}
		var input struct {
			Method string `json:"method"`
			Params struct {
				ID      string `json:"browserId"`
				Enabled bool   `json:"enabled"`
				LAN     bool   `json:"lanAccess"`
			} `json:"params"`
		}
		if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
			t.Error(err)
			return
		}
		switch input.Method {
		case "app.state":
			stateReads.Add(1)
			var state settingsSnapshot
			state.Settings.Desktop = preferences{Zoom: 1, ReaderSites: map[string]bool{}}
			state.Settings.Appearance.IconColor = "purple"
			json.NewEncoder(w).Encode(settingsObject{"result": state})
		case "app.connection":
			mu.Lock()
			json.NewEncoder(w).Encode(settingsObject{"result": status})
			mu.Unlock()
		case "app.webAccess":
			mu.Lock()
			json.NewEncoder(w).Encode(settingsObject{"result": web})
			mu.Unlock()
		case "app.updateWebAccess":
			webWrites.Add(1)
			select {
			case <-releaseWeb:
			case <-r.Context().Done():
				return
			}
			if rejectWeb.Load() {
				fmt.Fprint(w, `{"error":{"message":"Could not save Web access"}}`)
				return
			}
			mu.Lock()
			web.Enabled = input.Params.Enabled
			web.LAN = input.Params.LAN
			json.NewEncoder(w).Encode(settingsObject{"result": web})
			mu.Unlock()
			events <- "close"
		case "app.selectBrowser":
			writes.Add(1)
			selected <- input.Params.ID
			select {
			case <-release:
			case <-r.Context().Done():
				return
			}
			if reject.Load() {
				fmt.Fprint(w, `{"error":{"message":"Browser disconnected"}}`)
			} else {
				// Deliberately stale: the event stream has already confirmed a newer selection.
				json.NewEncoder(w).Encode(settingsObject{"result": settingsObject{"selectedBrowserId": input.Params.ID}})
			}
		default:
			t.Errorf("unexpected browser RPC: %s", input.Method)
		}
	}
	server := httptest.NewServer(http.HandlerFunc(handler))
	defer server.Close()
	replacement := httptest.NewServer(http.HandlerFunc(handler))
	defer replacement.Close()
	b := newBackend(nil)
	b.stdin = browserControlWriter{b, func() protocol.Connection {
		return protocol.Connection{Backend: replacement.URL, Token: "desktop"}
	}}
	s := &nativeConnectionsSession{ctx: ctx, cancel: cancel, rpc: nativeRPC{server.URL, "desktop"}}
	a := &desktopApp{ctx: ctx, backend: b, backendState: "ready", connections: s}
	done := make(chan struct{})
	go func() { a.connectionEvents(s, b); close(done) }()
	defer func() {
		appMain(a.stopConnectionsSession)
		select {
		case <-done:
		case <-time.After(5 * time.Second):
			t.Error("browser subscription survived cancellation")
		}
	}()
	waitBrowser(t, a, func(s *nativeConnectionsSession) bool {
		return s.browserLoaded && s.browsers.Selected == "one" && a.preferencesLoaded && a.iconColor == "purple"
	})
	if stateReads.Load() != 1 {
		t.Fatal("native startup duplicated the shared settings read")
	}
	appMain(func() {
		a.settings = &nativeSettings{app: a}
		a.startSettingsSession()
		a.settings.template = "unsaved icon template"
		if !a.settings.loaded || a.settings.rpc != s.rpc {
			t.Error("settings window did not reuse the shell's confirmed session")
		}
	})
	if streams.Load() != 1 || stateReads.Load() != 1 {
		t.Fatal("opening native settings created another subscription or state read")
	}
	appMain(func() {
		menu := a.browserMenuItem()
		menu.Submenu[1].Click(nil, nil)
		a.selectBrowser("two")
		if !s.browserBusy || s.browsers.Selected != "one" {
			t.Error("switch was duplicated or optimistically adopted")
		}
	})
	select {
	case id := <-selected:
		if id != "two" {
			t.Fatal("menu switched the wrong browser", id)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("menu never sent its browser selection")
	}
	mu.Lock()
	status.Selected = "two"
	mu.Unlock()
	events <- "browser.selectionChanged"
	waitBrowser(t, a, func(s *nativeConnectionsSession) bool { return s.browsers.Selected == "two" })
	// A later external selection must survive the delayed mutation response.
	mu.Lock()
	status.Selected = "one"
	mu.Unlock()
	events <- "browser.selectionChanged"
	waitBrowser(t, a, func(s *nativeConnectionsSession) bool { return s.browsers.Selected == "one" })
	release <- struct{}{}
	waitBrowser(t, a, func(s *nativeConnectionsSession) bool { return !s.browserBusy && s.browsers.Selected == "one" })
	if writes.Load() != 1 {
		t.Fatal("repeated clicks duplicated selection writes")
	}
	// A failed switch must retain the last confirmed selection and be visible.
	reject.Store(true)
	appMain(func() { a.selectBrowser("two") })
	release <- struct{}{}
	waitBrowser(t, a, func(s *nativeConnectionsSession) bool {
		return !s.browserBusy && s.browsers.Selected == "one" && s.browserError == "Browser disconnected"
	})
	mu.Lock()
	status.Browsers[0].Connected = false
	mu.Unlock()
	events <- "browser.changed"
	waitBrowser(t, a, func(s *nativeConnectionsSession) bool {
		return !s.browsers.Browsers[0].Connected && s.browserError == ""
	})
	// Drop the stream without publishing the listener event: reconnect must renew
	// the URL and read a fresh snapshot, including changes missed while offline.
	mu.Lock()
	status.Selected = "two"
	mu.Unlock()
	events <- "close"
	waitBrowser(t, a, func(s *nativeConnectionsSession) bool {
		return s.browserLoaded && s.webLoaded && s.browsers.Selected == "two" && s.rpc.backend == replacement.URL
	})
	if streams.Load() < 2 || a.window != nil || a.settingsWindow != nil {
		t.Fatal("browser updates required a window or failed to reconnect")
	}
	appMain(func() {
		if a.settings.rpc.backend != replacement.URL || a.settings.template != "unsaved icon template" {
			t.Error("renewing the shell session lost the window draft or connection")
		}
		a.stopSettingsSession()
	})
	// The same subscription mirrors Web settings while all native windows stay closed.
	appMain(func() {
		a.settings = &nativeSettings{app: a, port: "7332"}
		a.webAccessMenuItem().Submenu[0].Click(nil, nil)
		a.updateWebAccess(settingsObject{"enabled": false}, nil)
		if !s.webBusy || !s.web.Enabled {
			t.Error("Web toggle was duplicated or optimistically adopted")
		}
	})
	releaseWeb <- struct{}{}
	waitBrowser(t, a, func(s *nativeConnectionsSession) bool {
		return s.webLoaded && !s.webBusy && !s.web.Enabled && s.web.LAN
	})
	if webWrites.Load() != 1 {
		t.Fatal("repeated menu actions duplicated the Web mutation")
	}
	mu.Lock()
	web.Port, web.LocalAddress = 7444, "http://127.0.0.1:7444"
	web.Addresses = []string{"http://192.168.1.2:7444"}
	mu.Unlock()
	events <- "daemon.statusChanged"
	waitBrowser(t, a, func(s *nativeConnectionsSession) bool {
		return s.web.Port == 7444 && a.settings.port == "7444" && len(s.web.Addresses) == 1 && a.webAccessMenuItem().Label == locales.WebAccessPort("7444")
	})
	appMain(func() { a.settings.port = "7555" })
	mu.Lock()
	web.Port, web.LocalAddress = 8555, "http://127.0.0.1:8555"
	mu.Unlock()
	events <- "daemon.statusChanged"
	waitBrowser(t, a, func(s *nativeConnectionsSession) bool {
		return s.web.Port == 8555 && a.settings.port == "7555" && a.webAccessMenuItem().Label == locales.WebAccessPort("8555")
	})
	rejectWeb.Store(true)
	appMain(func() { a.webAccessMenuItem().Submenu[0].Click(nil, nil) })
	releaseWeb <- struct{}{}
	waitBrowser(t, a, func(s *nativeConnectionsSession) bool {
		return !s.webBusy && !s.web.Enabled && s.web.LAN && s.webError == "Could not save Web access" && a.webAccessMenuItem().Submenu[1].Disabled
	})
	// Re-enable Web without changing the remembered LAN preference, then
	// disable only LAN and keep local browsing available.
	rejectWeb.Store(false)
	appMain(func() { a.webAccessMenuItem().Submenu[0].Click(nil, nil) })
	releaseWeb <- struct{}{}
	waitBrowser(t, a, func(s *nativeConnectionsSession) bool {
		return s.webLoaded && !s.webBusy && s.web.Enabled && s.web.LAN
	})
	appMain(func() { a.webAccessMenuItem().Submenu[2].Click(nil, nil) })
	releaseWeb <- struct{}{}
	waitBrowser(t, a, func(s *nativeConnectionsSession) bool {
		return s.webLoaded && !s.webBusy && s.web.Enabled && !s.web.LAN && !a.webAccessMenuItem().Submenu[1].Disabled
	})
}
