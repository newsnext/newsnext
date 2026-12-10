package app

import (
	"slices"
	"testing"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
)

func TestSettingsAboutWithoutSharedState(t *testing.T) {
	previous := mygo.App.Version()
	mygo.App.SetVersion("1.2.3")
	t.Cleanup(func() { mygo.App.SetVersion(previous) })
	a := settingsTest(t)
	a.showAbout()
	if a.settingsTab != "about" || !a.settingsRequested || a.window != nil {
		t.Fatal("About requested a main page instead of the native settings tab")
	}
	a.updateChecks.Set(updateChecks{available: true})
	s := newNativeSettings(a)
	s.busy.Set(true)
	s.error.Set("Shared state unavailable")
	a.settings = s
	tester := ui.NewTester(s.view, 760, 560)
	t.Cleanup(tester.Close)
	for _, label := range []string{"NewsNext", "v1.2.3", "ourongxing", settingsText("appTagline"), settingsText("checkForUpdates")} {
		if !tester.HasText(label) {
			t.Fatalf("About did not show %q without shared state", label)
		}
	}
	if tester.HasText(settingsText("loadingSettings")) || tester.HasText(s.error.Peek()) {
		t.Fatal("shared-state loading or failure blocked About")
	}
	for _, link := range []struct{ label, url string }{
		{settingsText("website"), "https://newsnext.app/"},
		{settingsText("support"), "https://newsnext.app/support"},
		{"MPL-2.0", "https://www.mozilla.org/MPL/2.0/"},
	} {
		if err := tester.Click(link.label); err != nil {
			t.Fatal(err)
		}
		if !slices.Contains(tester.OpenedURLs(), link.url) {
			t.Fatalf("About did not open %s while a shared request was pending", link.url)
		}
	}
}

func TestSettingsUpdatesStayInAbout(t *testing.T) {
	oldCheck, oldFront := checkForUpdates, bringAppForward
	t.Cleanup(func() { checkForUpdates, bringAppForward = oldCheck, oldFront })
	checks := 0
	checkForUpdates = func() { checks++ }
	bringAppForward = func() {}
	a := settingsTest(t)
	a.updateChecks.Set(updateChecks{available: true})
	s := newNativeSettings(a)
	s.app.settingsLoaded.Set(true)
	a.settings = s
	tester := ui.NewTester(s.view, 760, 560)
	t.Cleanup(tester.Close)
	if tester.HasText(settingsText("checkForUpdates")) || tester.HasText(settingsText("automaticChecks")) || tester.HasText(settingsText("appVersion")) {
		t.Fatal("General still showed version or update controls")
	}
	if err := tester.Click(settingsText("about")); err != nil {
		t.Fatal(err)
	}
	if err := tester.Click(settingsText("aboutMenu") + ": " + settingsText("checkForUpdates")); err != nil {
		t.Fatal(err)
	}
	if checks != 1 || !tester.HasText(settingsText("automaticChecks")) {
		t.Fatal("About did not own the working update controls")
	}
}
