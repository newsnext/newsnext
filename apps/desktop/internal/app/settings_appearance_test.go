package app

import (
	"bytes"
	"testing"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	daemonprotocol "newsnext/server/protocol"
)

func TestSettingsWindowMaterialOpacity(t *testing.T) {
	for _, dark := range []bool{false, true} {
		name := "light"
		if dark {
			name = "dark"
		}
		t.Run(name, func(t *testing.T) {
			a := settingsTest(t)
			settings := newNativeSettings(a)
			a.settings = settings
			tester := ui.NewTester(settings.view, 760, 560)
			t.Cleanup(tester.Close)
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
	current := ui.NewSignal(16)
	var changes []int
	tester := ui.NewTester(func() {
		ui.Column().Style(s.Padding(20)).Children(func() {
			settingsFontSizeSlider(ui.NewSignal(float64(current.Get())), current.Get, func(value int) { changes = append(changes, value) })
		})
	}, 240, 80)
	t.Cleanup(tester.Close)
	if !tester.HasText(settingsText("defaultFontSize")) {
		t.Fatal("default font size was not shown")
	}
	r, ok := tester.Find(settingsText("fontSize"))
	if !ok {
		t.Fatal("font-size slider has no accessible label")
	}
	y := r.Y + r.H/2
	tester.PressButton(ui.Point{X: r.X + r.W/2, Y: y}, 0, 1)
	tester.MoveTo(ui.Point{X: r.X + r.W - 1, Y: y})
	tester.Frame()
	if len(changes) != 0 || !tester.HasText("24px") {
		t.Fatal("dragging must show the draft without saving")
	}
	current.Set(20)
	tester.Frame()
	if !tester.HasText("24px") {
		t.Fatal("a confirmed update replaced the active drag")
	}
	tester.ReleaseButton(ui.Point{X: r.X + r.W - 1, Y: y}, 0)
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
	current.Set(12)
	tester.Frame()
	tester.Key(0, ui.KeyLeft)
	if len(changes) != 2 {
		t.Fatal("the slider saved a value below the minimum")
	}
	current.Set(24)
	tester.Frame()
	tester.Key(0, ui.KeyRight)
	if len(changes) != 2 {
		t.Fatal("the slider saved a value above the maximum")
	}
}

func TestSettingsTypographyFollowsApp(t *testing.T) {
	a := settingsTest(t)
	settings := newNativeSettings(a)
	settings.app.settingsLoaded.Set(true)
	a.settings = settings
	settings.app.settingsSnapshot.Update(func(state *settingsSnapshot) { state.Settings.Appearance.FontFamily = "Arial" })
	settings.app.settingsSnapshot.Update(func(state *settingsSnapshot) { state.Settings.Appearance.FontSize = 16 })
	for _, dark := range []bool{false, true} {
		theme := a.settingsTheme(dark)
		if theme.Font != "Arial" || theme.FontSize != 14 {
			t.Fatalf("settings did not use shared typography: %q, %v", theme.Font, theme.FontSize)
		}
	}
	tester := ui.NewTester(settings.view, 760, 560)
	t.Cleanup(tester.Close)
	before, ok := tester.Find(settingsText("language"))
	if !ok {
		t.Fatal("the native settings row did not render")
	}
	settings.app.settingsSnapshot.Update(func(state *settingsSnapshot) { state.Settings.Appearance.FontSize = 24 })
	tester.Frame()
	after, ok := tester.Find(settingsText("language"))
	if !ok || after.H <= before.H {
		t.Fatal("settings text did not grow after the shared font size changed")
	}
	if theme := a.settingsTheme(false); theme.FontSize != 21 || theme.Spacing != 4 {
		t.Fatal("shared font size must scale text without scaling control spacing")
	}
	settings.app.settingsSnapshot.Update(func(state *settingsSnapshot) { state.Settings.Appearance.FontFamily = "Georgia" })
	tester.Frame()
	if a.settingsTheme(false).Font != "Georgia" {
		t.Fatal("the open settings window did not follow the new font family")
	}
	settings.app.settingsSnapshot.Update(func(state *settingsSnapshot) { state.Settings.Appearance.FontFamily = "" })
	settings.app.settingsSnapshot.Update(func(state *settingsSnapshot) { state.Settings.Appearance.FontSize = 12 })
	if theme := a.settingsTheme(false); theme.Font != "" || theme.FontSize != 10.5 {
		t.Fatal("settings did not return to the system font and shared size")
	}
}

func (a *desktopApp) settingsTheme(dark bool) *ui.Theme {
	var appearance daemonprotocol.AppearanceSettings
	if a.settings != nil {
		appearance = a.settingsSnapshot.Peek().Settings.Appearance
	}
	return settingsTheme(dark, a.selectedIconColor(), appearance.FontFamily, appearance.FontSize)
}

func TestAppearancePreviewSelection(t *testing.T) {
	current := ui.NewSignal("system")
	var changes []string
	tester := ui.NewTester(func() {
		settingsPreviewRow("themeMode", "themeModeDescription", []settingsPreview{
			{"system", "system", 0}, {"light", "light", 0}, {"dark", "dark", 0},
		}, current.Get, func(value string) { changes = append(changes, value) })
	}, 480, 160)
	t.Cleanup(tester.Close)
	dark, ok := tester.Find(settingsText("dark"))
	if !ok || dark.H < 70 {
		t.Fatalf("missing full preview target: %v", dark)
	}
	point := ui.Point{X: dark.X + dark.W/2, Y: dark.Y + 12}
	tester.ClickAt(point)
	if len(changes) != 1 || changes[0] != "dark" {
		t.Fatalf("preview click: %v", changes)
	}
	current.Set("dark")
	tester.Frame()
	tester.ClickAt(point)
	if len(changes) != 1 {
		t.Fatal("reselected theme was saved again")
	}
	if err := tester.Focus(settingsText("light")); err != nil {
		t.Fatal(err)
	}
	tester.Key(0, ui.KeySpace)
	if len(changes) != 2 || changes[1] != "light" {
		t.Fatalf("keyboard selection: %v", changes)
	}
	current.Set("light")
	tester.Resize(640, 240)
	wide, ok := tester.Find(settingsText("dark"))
	if !ok || wide.W <= dark.W || wide.H <= dark.H {
		t.Fatalf("preview did not scale with the window: %+v -> %+v", dark, wide)
	}
	tester.ClickAt(ui.Point{X: wide.Center().X, Y: wide.Y + wide.H - 6})
	if len(changes) != 3 || changes[2] != "dark" {
		t.Fatalf("preview label click: %v", changes)
	}
}

func TestScrollHelpMotion(t *testing.T) {
	for _, key := range []string{"rememberBoardScrollPosition", "timelineScrollAnchoring"} {
		t.Run(key, func(t *testing.T) {
			render := func(reduced bool) *ui.Tester {
				tester := ui.NewTester(func() { settingsScrollDemo(key) }, 268, settingsDemoHeight)
				t.Cleanup(tester.Close)
				tester.SetPreferences(ui.Preferences{ReduceMotion: reduced, TextScale: 1})
				return tester
			}
			tester := render(false)
			start := bytes.Clone(tester.Image().Pix)
			tester.Advance(750 * time.Millisecond)
			if bytes.Equal(start, tester.Image().Pix) {
				t.Fatal("demo did not move")
			}
			tester.Advance(2 * time.Second)
			end := bytes.Clone(tester.Image().Pix)
			tester.Advance(1500 * time.Millisecond)
			if !bytes.Equal(end, tester.Image().Pix) {
				t.Fatal("demo did not settle")
			}
			reduced := render(true)
			if !bytes.Equal(end, reduced.Image().Pix) {
				t.Fatal("reduced motion did not show final frame")
			}
		})
	}
}

func TestFontSampleFollowsSliderDraft(t *testing.T) {
	a := settingsTest(t)
	settings := newNativeSettings(a)
	a.settingsSnapshot.Update(func(state *settingsSnapshot) { state.Settings.Appearance.FontSize = 16 })
	tester := ui.NewTester(settings.appearanceView, 520, 1200)
	defer tester.Close()
	sample := func() float32 {
		r, ok := tester.Find(settingsText("fontSampleTitle"))
		if !ok {
			t.Fatal("missing font preview")
		}
		return r.H
	}
	initial := sample()
	r, ok := tester.Find(settingsText("defaultFontSize"))
	if !ok {
		t.Fatal("missing slider")
	}
	tester.PressButton(ui.Point{X: r.X - 50, Y: r.Y + r.H/2}, 0, 1)
	tester.MoveTo(ui.Point{X: r.X - 12, Y: r.Y + r.H/2})
	tester.Frame()
	if sample() <= initial || a.settingsSnapshot.Peek().Settings.Appearance.FontSize != 16 {
		t.Fatal("draft should enlarge only the sample during drag")
	}
}
