package app

import (
	"testing"

	"github.com/egoist/mygo/ui"
)

func TestSettingsWindowMaterialOpacity(t *testing.T) {
	for _, dark := range []bool{false, true} {
		name := "light"
		if dark {
			name = "dark"
		}
		t.Run(name, func(t *testing.T) {
			a := settingsTest(t)
			s := &nativeSettings{app: a}
			a.settings = s
			tester := ui.NewTester(s.view, 760, 560)
			tester.SetDark(dark)
			for _, state := range []struct {
				name               string
				material           bool
				reduceTransparency bool
				alpha              uint8
			}{
				{"unsupported", false, false, 255},
				{"material", true, false, 128},
				{"reduce-transparency", true, true, 255},
				{"unsupported-with-reduce-transparency", false, true, 255},
				{"restored-material", true, false, 128},
				{"material-removed", false, false, 255},
			} {
				tester.SetVibrancy(state.material)
				tester.SetPreferences(ui.Preferences{ReduceTransparency: state.reduceTransparency})
				// This point is in the detail panel's blank bottom-right inset.
				if pixel := tester.Image().RGBAAt(750, 550); pixel.A != state.alpha {
					t.Errorf("%s: background alpha = %d, want %d", state.name, pixel.A, state.alpha)
				}
			}
		})
	}
}

func TestSettingsFontSizeSlider(t *testing.T) {
	current := 16
	var changes []int
	tester := ui.NewTester(func(c *ui.Context) {
		ui.Column(c).Padding(20).Children(func() {
			settingsFontSizeSlider(c, current, func(value int) { changes = append(changes, value) })
		})
	}, 240, 80)
	if !tester.HasText(settingsText("defaultFontSize")) {
		t.Fatal("default font size was not shown")
	}
	r, ok := tester.Find(settingsText("fontSize"))
	if !ok {
		t.Fatal("font-size slider has no accessible label")
	}
	y := r.Y + r.H/2
	tester.Press(r.X+r.W/2, y)
	tester.Move(r.X+r.W-1, y)
	tester.Frame()
	if len(changes) != 0 || !tester.HasText("24px") {
		t.Fatal("dragging must show the draft without saving")
	}
	current = 20
	tester.Frame()
	if !tester.HasText("24px") {
		t.Fatal("a confirmed update replaced the active drag")
	}
	tester.Release(r.X+r.W-1, y)
	if len(changes) != 1 || changes[0] != 24 {
		t.Fatalf("release saved %v, want one final value of 24", changes)
	}
	// The daemon remains authoritative until it confirms a new value.
	tester.Frame()
	if !tester.HasText("20px") {
		t.Fatal("the idle slider did not follow confirmed settings")
	}
	tester.Key(0, ui.KeyRight)
	if len(changes) != 2 || changes[1] != 21 {
		t.Fatalf("keyboard adjustment saved %v, want a 1px step", changes)
	}
	current = 12
	tester.Frame()
	tester.Key(0, ui.KeyLeft)
	if len(changes) != 2 {
		t.Fatal("the slider saved a value below the minimum")
	}
	current = 24
	tester.Frame()
	tester.Key(0, ui.KeyRight)
	if len(changes) != 2 {
		t.Fatal("the slider saved a value above the maximum")
	}
}

func TestSettingsTypographyFollowsApp(t *testing.T) {
	a := settingsTest(t)
	s := &nativeSettings{app: a, loaded: true}
	a.settings = s
	s.snapshot.Settings.Appearance.FontFamily = "Arial"
	s.snapshot.Settings.Appearance.FontSize = 16
	for _, dark := range []bool{false, true} {
		theme := a.settingsTheme(dark)
		if theme.Font != "Arial" || theme.FontSize != 14 {
			t.Fatalf("settings did not use shared typography: %q, %v", theme.Font, theme.FontSize)
		}
	}
	tester := ui.NewTester(s.view, 760, 560)
	before, ok := tester.Find(settingsText("language"))
	if !ok {
		t.Fatal("the native settings row did not render")
	}
	s.snapshot.Settings.Appearance.FontSize = 24
	tester.Frame()
	after, ok := tester.Find(settingsText("language"))
	if !ok || after.H <= before.H {
		t.Fatal("settings text did not grow after the shared font size changed")
	}
	if theme := a.settingsTheme(false); theme.FontSize != 21 || theme.Spacing != 4 {
		t.Fatal("shared font size must scale text without scaling control spacing")
	}
	s.snapshot.Settings.Appearance.FontFamily = "Georgia"
	tester.Frame()
	if a.settingsTheme(false).Font != "Georgia" {
		t.Fatal("the open settings window did not follow the new font family")
	}
	s.snapshot.Settings.Appearance.FontFamily = ""
	s.snapshot.Settings.Appearance.FontSize = 12
	if theme := a.settingsTheme(false); theme.Font != "" || theme.FontSize != 10.5 {
		t.Fatal("settings did not return to the system font and shared size")
	}
}
