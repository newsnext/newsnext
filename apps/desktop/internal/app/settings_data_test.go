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
