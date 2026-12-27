package app

import (
	"math"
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
	if a.settingsTab != "about" || !a.settingsRequested {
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
	if tester.HasExactText("ourongxing") || tester.HasText(settingsText("licenseNotice")) {
		t.Fatal("About repeated the footer credit or license")
	}
	for _, link := range []struct{ label, url string }{
		{settingsText("website"), "https://newsnext.app/"},
		{settingsText("support"), "https://newsnext.app/support"},
		{"MPL-2.0", "https://www.mozilla.org/MPL/2.0/"},
	} {
		if _, ok := tester.AccessByRole(ui.RoleLink, link.label); !ok {
			t.Fatalf("missing About link %q", link.label)
		}
		if err := tester.Click(link.label); err != nil {
			t.Fatal(err)
		}
		if !slices.Contains(tester.OpenedURLs(), link.url) {
			t.Fatalf("About did not open %s while a shared request was pending", link.url)
		}
	}
}

func TestSettingsAboutVersionAndUpdates(t *testing.T) {
	a := settingsTest(t)
	a.settingsTab = "about"
	a.settingsSnapshot.Update(func(state *settingsSnapshot) { state.Settings.Appearance.FontSize = 24 })
	settings := newNativeSettings(a)
	tester := ui.NewTester(settings.view, 720, 420)
	defer tester.Close()
	tester.SetLocale("en")
	defer tester.SetLocale("")
	label := settingsText("appVersion")
	version, ok := tester.Find(label)
	if !ok || tester.HasText(settingsText("checkForUpdates")) || tester.HasText(settingsText("automaticChecks")) {
		t.Fatal("expected version information without unavailable update controls")
	}
	a.updateChecks.Set(updateChecks{available: true})
	tester.Frame()
	title, ok := tester.Find(label)
	check, found := tester.AccessByRole(ui.RoleButton, settingsText("checkForUpdates"))
	if !ok || !found || title.W < version.W || math.Abs(float64(title.Center().Y-check.Bounds.Center().Y)) > 1 {
		t.Fatalf("version and update action should fit on one row: %v, %v", title, check.Bounds)
	}
	if check.Bounds.W+1 < check.UnclippedBounds.W || check.Bounds.H+1 < check.UnclippedBounds.H {
		t.Fatalf("update action was clipped from %v to %v", check.UnclippedBounds, check.Bounds)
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
	if err := tester.Click(settingsText("checkForUpdates")); err != nil {
		t.Fatal(err)
	}
	if checks != 1 || !tester.HasText(settingsText("automaticChecks")) {
		t.Fatal("About did not own the working update controls")
	}
}
