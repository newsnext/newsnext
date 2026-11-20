package app

import (
	"context"
	"errors"
	"newsnext/desktop/internal/control"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
)

func settingsTest(t *testing.T) *desktopApp {
	t.Helper()
	return &desktopApp{zoom: 1, settingsTab: "general", connection: control.Connection{Root: t.TempDir()}}
}

func TestDesktopSettingsZoom(t *testing.T) {
	a, flush, fail := preferenceTest(t)
	for _, value := range []float64{.5, 1.2, 2, 1, 0, 3, 1} {
		if err := a.setZoom(value); err != nil {
			t.Fatal(err)
		}
		flush()
		if a.zoom < .5 || a.zoom > 2 {
			t.Fatal("menu zoom exceeded its bounds")
		}
	}
	fail(true)
	if err := a.setZoom(1.5); err != nil {
		t.Fatal(err)
	}
	flush()
	if a.zoom != 1 {
		t.Fatal("failed persistence did not roll back zoom")
	}
	stale := settingsSnapshot{Revision: 0}
	stale.Settings.Desktop.Zoom = 2
	a.receivePreferences(stale)
	if a.zoom != 1 {
		t.Fatal("stale snapshot replaced confirmed preferences")
	}
}

func TestDesktopPreferencesCoalescePendingWrites(t *testing.T) {
	a, flush, _ := preferenceTest(t)
	for _, zoom := range []float64{1.1, 1.2, 1.3, 1.4} {
		if err := a.setZoom(zoom); err != nil {
			t.Fatal(err)
		}
	}
	if err := a.setReaderSite("example.test", true); err != nil {
		t.Fatal(err)
	}
	if len(a.pendingPreferences) != 2 {
		t.Fatal("pending preferences did not merge zoom and Reader settings")
	}
	flush()
	flush()
	if a.preferencesBusy || a.pendingPreferences != nil || a.zoom != 1.4 || !a.readerSites["example.test"] {
		t.Fatal("coalescing lost the latest desktop preferences")
	}
}

func preferenceTest(t *testing.T) (*desktopApp, func(), func(bool)) {
	t.Helper()
	oldPatch, oldMain := patchDesktopPreferences, appMain
	t.Cleanup(func() { patchDesktopPreferences, appMain = oldPatch, oldMain })
	callbacks := make(chan func(), 32)
	appMain = func(fn func()) { callbacks <- fn }
	failed := false
	var state settingsSnapshot
	state.Settings.Desktop = preferences{Zoom: 1, ReaderSites: map[string]bool{}}
	patchDesktopPreferences = func(_ context.Context, _ nativeRPC, patch settingsObject, result *settingsSnapshot) error {
		if failed {
			return errors.New("Save failed")
		}
		if _, exists := patch["readerSites"]; exists {
			state.Settings.Desktop.ReaderSites = nil
		}
		encoded, _ := json.Marshal(patch)
		if err := json.Unmarshal(encoded, &state.Settings.Desktop); err != nil {
			return err
		}
		state.Revision++
		*result = state
		return nil
	}
	a := settingsTest(t)
	a.ctx = context.Background()
	a.connection.Backend = "http://127.0.0.1"
	a.receivePreferences(state)
	flush := func() {
		t.Helper()
		select {
		case fn := <-callbacks:
			fn()
		case <-time.After(5 * time.Second):
			t.Fatal("preference write did not complete")
		}
	}
	return a, flush, func(value bool) { failed = value }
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
	oldMain := settingsMain
	defer func() { settingsMain = oldMain }()
	settingsMain = func(fn func()) { fn() }
	a := settingsTest(t)
	d := &Desktop{a}
	if err := d.OpenSettings("connections"); err != nil {
		t.Fatal(err)
	}
	if a.requested || !a.settingsRequested || a.settingsTab != "connections" {
		t.Fatal("settings must stay pending without requesting the main window")
	}
	if err := d.OpenSettings("unknown"); err == nil {
		t.Fatal("unknown settings category accepted")
	}
	a.quitting = true
	a.requested = false
	a.settingsRequested = false
	a.showSettings()
	if a.requested || a.settingsRequested {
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
	if checks != 1 || fronts != 1 || len(automatic) != 1 || !automatic[0] {
		t.Fatal("update actions ignored lifecycle guards")
	}
}
