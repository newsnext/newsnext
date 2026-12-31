package app

import (
	"testing"

	"newsnext/desktop/internal/app/locales"
)

func TestOpenTrayTracksServerRestart(t *testing.T) {
	a := newDesktopApp()
	a.backendState = "ready"
	a.connections = &nativeConnectionsSession{browserLoaded: true, webLoaded: true, web: webAccessSettings{Port: 7332}}
	a.trayMenu = a.buildTrayMenu()
	server := a.trayMenu.ItemByID("server")
	restart := a.trayMenu.ItemByID("restart-server")
	browser := a.trayMenu.ItemByID("browser")
	web := a.trayMenu.ItemByID("web-access")
	if !restart.KeepOpen || !restart.IsEnabled() {
		t.Fatal("restart should be available and keep the menu open")
	}

	a.backendState, a.connections = "restarting", nil
	a.updateTrayStatus()
	if server.Label != locales.ServerStatus(locales.Restarting()) || restart.IsEnabled() ||
		browser.Label != locales.BrowserExtensionStatus(locales.BrowserServerUnavailable()) || web.Label != locales.WebAccess() {
		t.Fatal("open tray did not reflect the pending restart")
	}

	a.backendState, a.connections = "ready", &nativeConnectionsSession{}
	a.updateTrayStatus()
	if server.Label != locales.ServerStatus(locales.Running()) || !restart.IsEnabled() {
		t.Fatal("open tray did not recover after restart")
	}
	a.connections.browserLoaded, a.connections.webLoaded = true, true
	a.connections.web.Port = 7444
	a.updateTrayStatus()
	if browser.Label != locales.BrowserExtensionStatus(locales.BrowserDisconnected()) || web.Label != locales.WebAccessPort("7444") {
		t.Fatal("open tray did not show the restored connections")
	}

	a.backendState, a.connections = "restarting", nil
	a.trayMenu = a.buildTrayMenu()
	a.backendState = "failed"
	a.updateTrayStatus()
	if a.trayMenu.ItemByID("server").Label != locales.ServerStatus(locales.BackendStopped()) || !a.trayMenu.ItemByID("restart-server").IsEnabled() {
		t.Fatal("a tray opened during restart did not allow retry after failure")
	}
}
