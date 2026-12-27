package app

import (
	"errors"
	"testing"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	"newsnext/desktop/internal/app/locales"
)

func settingsTest(t *testing.T) *desktopApp {
	t.Helper()
	a := newDesktopApp()
	a.root = t.TempDir()
	return a
}

func checkSettingsTitleHelp(t *testing.T, tester *ui.Tester, key, help string) ui.Rect {
	t.Helper()
	title, ok := tester.Find(settingsText(key))
	if !ok || tester.HasText(help) {
		t.Fatalf("%s: expected a title without inline help", key)
	}
	tester.MoveTo(ui.Point{X: title.X + title.W + uiSpacing + 12, Y: title.Center().Y})
	tester.Advance(time.Second)
	tip, found := tester.Find(help)
	if !found || tip.X < title.X+title.W {
		t.Fatalf("%s: expected help beside title %v, got %v", key, title, tip)
	}
	tester.MoveTo(ui.Point{X: 4, Y: 4})
	tester.Advance(time.Second)
	if tester.HasText(help) {
		t.Fatalf("%s: help remained visible", key)
	}
	return tip
}

func TestSettingsHelpNearWindowEdges(t *testing.T) {
	tester := ui.NewTester(func() {
		ui.Column().Style(s.Padding(152, 0, 0, 180)).Children(func() {
			settingsHeadingWithHelp("shortcuts", "keyboardShortcutsDescription")
		})
	}, 480, 180)
	defer tester.Close()
	tester.SetLocale("en")
	defer tester.SetLocale("")
	tester.Frame()
	tip := checkSettingsTitleHelp(t, tester, "shortcuts", settingsText("keyboardShortcutsDescription"))
	if tip.X+tip.W > 480 || tip.Y < 0 || tip.Y+tip.H > 180 {
		t.Fatalf("help leaves the window: %v", tip)
	}
}

func TestSettingsTitleHelp(t *testing.T) {
	settings := newNativeSettings(settingsTest(t))
	settings.app.settingsSnapshot.Update(func(state *settingsSnapshot) { state.Settings.General.FeedIcon.Source = "custom" })
	tester := ui.NewTester(func() {
		ui.Column().Style(s.Width(s.Fill)).Children(func() {
			settings.appearanceView()
			settings.notificationsView()
			settings.shortcutsView()
		})
	}, 480, 1440)
	defer tester.Close()
	defer tester.SetLocale("")
	for _, lang := range []string{"en", "zh-Hans", "zh-Hant"} {
		tester.SetLocale(lang)
		tester.Frame()
		checkSettingsTitleHelp(t, tester, "themeMode", settingsText("themeModeDescription"))
		checkSettingsTitleHelp(t, tester, "layoutDensity", settingsText("layoutDensityDescription"))
		checkSettingsTitleHelp(t, tester, "urlTemplate", locales.NativeIconTemplateHint("{hostname}", "{origin}", "{url}"))
		checkSettingsTitleHelp(t, tester, "notifications", settingsText("notificationDescription"))
		checkSettingsTitleHelp(t, tester, "shortcuts", settingsText("keyboardShortcutsDescription"))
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
	a.queueDeepLinkRoute("/settings/webAccess")
	a.openRequestedRoute()
	if a.requested || !a.settingsRequested || a.settingsTab != "webAccess" {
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
