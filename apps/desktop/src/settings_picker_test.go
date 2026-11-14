package main

import (
	"fmt"
	"math"
	"testing"

	"github.com/egoist/mygo/ui"
)

func TestSettingsPickerExpandsAroundSelectedOption(t *testing.T) {
	a := settingsTest(t)
	current := "last"
	tester := ui.NewTester(func(c *ui.Context) {
		c.SetTheme(a.settingsTheme(false))
		ui.Column(c).Fill().Padding(100, 20).Children(func() {
			settingsPicker(c, "language", current, []settingsChoice{
				{"first", "First option", false},
				{"disabled", "Disabled option", true},
				{"last", "Last option", false},
			}, func(value string) { current = value })
		})
	}, 400, 400)
	trigger, ok := tester.Find(settingsText("language"))
	if !ok {
		t.Fatal("picker trigger is missing")
	}
	x, y := trigger.X+trigger.W/2, trigger.Y+trigger.H/2
	tester.ClickAt(x, y)
	tester.Move(390, 390)
	option, ok := tester.Find("Last option")
	if !ok || math.Abs(float64(option.Y+option.H/2-y)) > 1 {
		t.Fatalf("selected option did not occupy the original button: trigger=%+v option=%+v", trigger, option)
	}
	first, found := tester.Find("First option")
	if found {
		pixels := tester.Image()
		px := int(trigger.X) + 130
		if pixels.RGBAAt(px, int(y)) != pixels.RGBAAt(px, int(first.Y+first.H/2)) {
			t.Fatal("selected option retained a separate background")
		}
	}
	if !tester.HasText("First option") {
		t.Fatal("expanded picker omitted other options")
	}
	tester.Key(0, ui.KeyEscape)
	if tester.HasText("First option") {
		t.Fatal("Escape did not close the popup")
	}
	tester.Wheel(x, y, 0, -40)
	tester.Scroll(x, y, 0, -60)
	if current != "last" {
		t.Fatal("scrolling over the closed picker changed the selection")
	}
	tester.ClickAt(x, y)
	tester.Key(0, ui.KeyUp)
	tester.Key(0, ui.KeyEnter)
	if current != "first" || tester.HasText("Last option") {
		t.Fatal("keyboard selection did not choose and close the menu")
	}
}

func TestSettingsIconSourceUsesSharedPicker(t *testing.T) {
	a := settingsTest(t)
	s := &nativeSettings{app: a, loaded: true}
	a.settings = s
	s.snapshot.Settings.General.FeedIcon.Source = "google"
	tester := ui.NewTester(func(c *ui.Context) {
		c.SetTheme(a.settingsTheme(false))
		s.appearanceView(c)
	}, 760, 1000)
	trigger, ok := tester.Find("Google")
	if !ok {
		t.Fatal("icon source did not show its current choice")
	}
	tester.ClickAt(trigger.X+trigger.W/2, trigger.Y+trigger.H/2)
	google, found := tester.Find("Google")
	if !found || math.Abs(float64(google.Y+google.H/2-trigger.Y-trigger.H/2)) > 1 {
		t.Fatal("icon source did not expand around its current option")
	}
	if !tester.HasText("Favicon.im") || !tester.HasText("DuckDuckGo") {
		t.Fatal("icon source options were not rendered")
	}
	tester.Key(0, ui.KeyEscape)
	if tester.HasText("DuckDuckGo") {
		t.Fatal("Escape left the icon source menu open")
	}
}

func TestSettingsPickerStaysOverTriggerNearWindowEdges(t *testing.T) {
	for _, top := range []float32{8, 170, 350} {
		for _, current := range []string{"first", "middle", "last"} {
			a := settingsTest(t)
			tester := ui.NewTester(func(c *ui.Context) {
				c.SetTheme(a.settingsTheme(false))
				ui.Column(c).Fill().Padding(top, 20, 0).Children(func() {
					settingsPicker(c, "language", current, []settingsChoice{
						{"first", "First option", false},
						{"second", "Second option", false},
						{"middle", "Middle option", false},
						{"fourth", "Fourth option", false},
						{"last", "Last option", false},
					}, func(string) {})
				})
			}, 400, 400)
			trigger, _ := tester.Find(settingsText("language"))
			tester.ClickAt(trigger.X+trigger.W/2, trigger.Y+trigger.H/2)
			label := map[string]string{"first": "First option", "middle": "Middle option", "last": "Last option"}[current]
			option, found := tester.Find(label)
			center := trigger.Y + trigger.H/2
			if !found || math.Abs(float64(option.Y+option.H/2-center)) > 1 {
				t.Fatalf("top=%v current=%s: selected option %+v moved away from trigger center %v", top, current, option, center)
			}
		}
	}
}

func TestSettingsPickerOverflowScrollsWithoutChoosing(t *testing.T) {
	a := settingsTest(t)
	current := "Option 00"
	var options []settingsChoice
	for index := 0; index < 20; index++ {
		value := fmt.Sprintf("Option %02d", index)
		options = append(options, settingsChoice{value, value, false})
	}
	tester := ui.NewTester(func(c *ui.Context) {
		c.SetTheme(a.settingsTheme(false))
		ui.Column(c).Fill().Padding(300, 20, 0).Children(func() {
			settingsPicker(c, "language", current, options, func(value string) { current = value })
		})
	}, 400, 400)
	trigger, _ := tester.Find(settingsText("language"))
	x, y := trigger.X+80, trigger.Y+trigger.H/2
	tester.ClickAt(x, y)
	tester.Scroll(x, y, 0, 1000)
	if current != "Option 00" {
		t.Fatal("browsing the scrollable list changed the selection")
	}
	last, found := tester.Find("Option 19")
	if !found || last.Y < trigger.Y-1 || last.Y+last.H > 396 {
		t.Fatalf("scrolling did not reveal the last option within the available room: %+v", last)
	}
	if err := tester.Click("Option 19"); err != nil {
		t.Fatal(err)
	}
	if current != "Option 19" {
		t.Fatal("clicking the scrolled option did not choose it")
	}
}
