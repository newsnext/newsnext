package app

import (
	"testing"
	"time"

	"github.com/egoist/mygo/ui"
)

func TestMigrationHelpOnHover(t *testing.T) {
	settings := newNativeSettings(settingsTest(t))
	tester := ui.NewTester(func() { ui.Column().Children(settings.dataView) }, 478, 900)
	defer tester.Close()
	defer tester.SetLocale("")
	for _, lang := range []string{"en", "zh-Hans", "zh-Hant"} {
		tester.SetLocale(lang)
		tester.Frame()
		help := settingsText("migrationHelp")
		open, ok := tester.Find(settingsText("open"))
		if !ok || !tester.HasText(settingsText("configurationFolder")) || tester.HasText(help) {
			t.Fatalf("%s: unexpected initial controls", lang)
		}
		// Button inset, row gap and half the information icon slot.
		tester.MoveTo(ui.Point{X: open.X - 10 - 10 - 12, Y: open.Y + open.H/2})
		tester.Advance(time.Second)
		if !tester.HasText(help) {
			t.Fatalf("%s: missing migration tooltip", lang)
		}
		tester.MoveTo(ui.Point{X: 10, Y: 880})
		tester.Advance(time.Second)
		if tester.HasText(help) {
			t.Fatalf("%s: migration tooltip remained visible", lang)
		}
	}
}

func TestSettingsResetRequiresSecondActivation(t *testing.T) {
	a := settingsTest(t)
	calls := 0
	tester := ui.NewTester(func() {
		ui.Current().SetTheme(a.settingsTheme(false))
		ui.Shortcut(0, ui.KeyEscape, func() { t.Fatal("Escape reached the window shortcut") })
		ui.Column().Children(func() {
			settingsGroup(func() { settingsResetRow(func() { calls++ }) })
			settingsAction("Other")
		})
	}, 478, 180)
	t.Cleanup(tester.Close)
	click := func(key string) {
		t.Helper()
		if err := tester.Click(settingsText(key)); err != nil {
			t.Fatal(err)
		}
	}
	arm := func() {
		t.Helper()
		click("resetAction")
		if calls != 0 || !tester.HasText(settingsText("confirmClear")) {
			t.Fatal("first activation must only request confirmation")
		}
	}
	arm()
	tester.Key(0, ui.KeyEscape)
	arm()
	if err := tester.Click("Other"); err != nil {
		t.Fatal(err)
	}
	arm()
	tester.Advance(4 * time.Second)
	arm()
	click("confirmClear")
	if calls != 0 {
		t.Fatal("a rapid double-click confirmed the reset")
	}
	tester.Advance(time.Second)
	click("confirmClear")
	if calls != 1 || tester.HasText(settingsText("confirmClear")) {
		t.Fatal("second activation must reset once and disarm")
	}
}
