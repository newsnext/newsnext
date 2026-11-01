package main

import (
	"encoding/json"
	"errors"
	"newsnext/desktop/src/internal/protocol"
	"os"
	"path/filepath"
	"testing"
)

func settingsTest(t *testing.T) *desktopApp {
	t.Helper()
	return &desktopApp{zoom: 1, settingsTab: "general", connection: protocol.Connection{Root: t.TempDir()}}
}

func TestDesktopSettingsZoom(t *testing.T) {
	old := settingsMain
	defer func() { settingsMain = old }()
	settingsMain = func(fn func()) { fn() }
	a := settingsTest(t)
	for _, value := range []float64{.5, 1.2, 2, 1} {
		if err := a.setZoom(value); err != nil {
			t.Fatal(err)
		}
	}
	for _, value := range []float64{0, 3} {
		if err := a.setZoom(value); err != nil || a.zoom < .5 || a.zoom > 2 {
			t.Fatal("menu zoom exceeded its bounds")
		}
	}
	if err := a.setZoom(1); err != nil {
		t.Fatal(err)
	}
	reopened := &desktopApp{connection: a.connection}
	reopened.loadPreferences()
	if reopened.zoom != 1 {
		t.Fatal("zoom was not persisted")
	}
	path := filepath.Join(a.connection.Root, "runtime", "desktop", "window.json")
	if err := os.Mkdir(path+".tmp", 0o700); err != nil {
		t.Fatal(err)
	}
	if err := a.setZoom(1.5); err == nil || a.zoom != 1 {
		t.Fatal("failed persistence did not roll back zoom")
	}
	data, err := os.ReadFile(path)
	var saved preferences
	if err != nil || json.Unmarshal(data, &saved) != nil || saved.Zoom != 1 {
		t.Fatal("failed write replaced saved zoom")
	}
}

func TestDesktopSettingsInstallRetry(t *testing.T) {
	oldInstall, oldMain := installCLICommand, settingsMain
	defer func() { installCLICommand, settingsMain = oldInstall, oldMain }()
	callbacks := make(chan func(), 1)
	settingsMain = func(fn func()) { callbacks <- fn }
	installCLICommand = func(string, string) (string, error) { return "", errors.New("Install failed") }
	a := settingsTest(t)
	if !a.installCLI() || a.installCLI() {
		t.Fatal("installation must run once")
	}
	(<-callbacks)()
	if a.settingsInstalling || a.settingsMessage != "Install failed" {
		t.Fatal("failed installation was not published")
	}
	installCLICommand = func(string, string) (string, error) { return "/tmp/newsnext", nil }
	if !a.installCLI() {
		t.Fatal("retry rejected")
	}
	(<-callbacks)()
	if a.settingsInstalling || a.settingsMessage != "" || a.settingsInstallPath != "/tmp/newsnext" {
		t.Fatal("installation retry failed")
	}
}

func TestDesktopSettingsRequest(t *testing.T) {
	oldMain, oldShow := settingsMain, showSettingsMainWindow
	defer func() { settingsMain, showSettingsMainWindow = oldMain, oldShow }()
	settingsMain = func(fn func()) { fn() }
	shown := 0
	showSettingsMainWindow = func(*desktopApp) { shown++ }
	a := settingsTest(t)
	d := &Desktop{a}
	if err := d.OpenSettings("connections"); err != nil {
		t.Fatal(err)
	}
	if shown != 1 || !a.settingsRequested || a.settingsTab != "connections" || !d.GetSettings().OpenRequested {
		t.Fatal("menu did not request the main Web settings dialog")
	}
	d.SetSettingsVisible(true)
	if a.settingsRequested || !a.settingsVisible {
		t.Fatal("opening the dialog did not acknowledge its pending request")
	}
	d.SetSettingsVisible(false)
	if a.settingsVisible {
		t.Fatal("closing the dialog did not clear its visibility")
	}
	if err := d.OpenSettings("unknown"); err == nil {
		t.Fatal("unknown settings category accepted")
	}
	a.quitting = true
	a.showSettings()
	if shown != 1 || a.settingsRequested {
		t.Fatal("shutdown reopened settings")
	}
}

func TestDesktopUpdateActions(t *testing.T) {
	oldCheck, oldFront, oldSet := checkForUpdates, bringAppForward, setUpdateChecks
	defer func() { checkForUpdates, bringAppForward, setUpdateChecks = oldCheck, oldFront, oldSet }()
	checks, fronts := 0, 0
	var automatic []bool
	checkForUpdates = func() { checks++ }
	bringAppForward = func() { fronts++ }
	setUpdateChecks = func(value bool) { automatic = append(automatic, value) }
	a := settingsTest(t)
	a.updatesAvailable = true
	a.checkUpdates()
	a.setAutomaticUpdateChecks(true)
	a.setAutomaticUpdateChecks(true)
	a.quitting = true
	a.checkUpdates()
	a.setAutomaticUpdateChecks(false)
	if checks != 1 || fronts != 1 || len(automatic) != 1 || !automatic[0] || a.settingsRevision != 1 {
		t.Fatal("update actions ignored lifecycle guards")
	}
}
