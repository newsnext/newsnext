package app

import (
	"errors"
	"testing"
)

func settingsTest(t *testing.T) *desktopApp {
	t.Helper()
	a := newDesktopApp()
	a.root = t.TempDir()
	return a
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
	if a.cliInstallation.Peek() != (cliInstallation{message: "Install failed"}) {
		t.Fatal("failed installation was not published")
	}
	installCLICommand = func(string, string) (string, error) { return "/tmp/newsnext", nil }
	if !a.installCLI() {
		t.Fatal("retry rejected")
	}
	(<-callbacks)()
	if a.cliInstallation.Peek() != (cliInstallation{path: "/tmp/newsnext"}) {
		t.Fatal("installation retry failed")
	}
}

func TestDesktopSettingsRequest(t *testing.T) {
	a := settingsTest(t)
	a.queueDeepLinkRoute("/settings/connections")
	a.openRequestedRoute()
	if a.requested || !a.settingsRequested || a.settingsTab != "connections" {
		t.Fatal("settings must stay pending without requesting the browser")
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
	a.updateChecks.Set(updateChecks{available: true})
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
