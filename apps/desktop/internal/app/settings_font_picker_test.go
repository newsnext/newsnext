package app

import (
	"fmt"
	"testing"

	"github.com/egoist/mygo/ui"
)

func TestSettingsFontPickerFiltersAndCommitsOnlyChosenFonts(t *testing.T) {
	a := settingsTest(t)
	current := ui.NewSignal("System")
	saves := 0
	tester := ui.NewTester(func() {
		c := ui.Current()
		c.SetTheme(a.settingsTheme(false))
		settingsFontPicker(current.Get, func() []string { return []string{"System", "Alpha", "Beta", "Beta Serif"} }, func(font string) {
			current.Set(font)
			saves++
		})
	}, 400, 400)
	t.Cleanup(tester.Close)
	if err := tester.Click(settingsText("font")); err != nil {
		t.Fatal(err)
	}
	tester.Type("Beta")
	if tester.HasText("Alpha") || !tester.HasText("Beta Serif") || saves != 0 {
		t.Fatal("typing did not filter fonts without saving")
	}
	tester.Key(0, ui.KeyEnter)
	if current.Peek() != "Beta" || saves != 1 || tester.HasText("Beta Serif") {
		t.Fatal("Enter did not commit the matching font and close the menu")
	}
	if err := tester.Click(settingsText("font")); err != nil {
		t.Fatal(err)
	}
	tester.Type("not-a-font")
	if !tester.HasText(settingsText("noMatchingFonts")) {
		t.Fatal("empty font search did not show feedback")
	}
	tester.Key(0, ui.KeyEscape)
	if current.Peek() != "Beta" || saves != 1 || tester.HasText(settingsText("noMatchingFonts")) {
		t.Fatal("canceling font search changed the saved font or left the menu open")
	}
}

func TestSettingsFontPickerKeyboardScrollsLongLists(t *testing.T) {
	a := settingsTest(t)
	current := ui.NewSignal("System")
	fonts := []string{current.Peek()}
	for index := 0; index < 30; index++ {
		fonts = append(fonts, fmt.Sprintf("Font %02d", index))
	}
	tester := ui.NewTester(func() {
		c := ui.Current()
		c.SetTheme(a.settingsTheme(false))
		settingsFontPicker(current.Get, func() []string { return fonts }, func(font string) { current.Set(font) })
	}, 400, 400)
	t.Cleanup(tester.Close)
	if err := tester.Click(settingsText("font")); err != nil {
		t.Fatal(err)
	}
	for index := 0; index < 20; index++ {
		tester.Key(0, ui.KeyDown)
	}
	option, ok := tester.Find("Font 18")
	if !ok || option.Y < 26 || option.Y+option.H > 234 {
		t.Fatalf("keyboard highlight did not scroll into the bounded menu: %+v", option)
	}
	tester.Key(0, ui.KeyEnter)
	if current.Peek() != "Font 18" {
		t.Fatalf("got selected font %q", current)
	}
}
