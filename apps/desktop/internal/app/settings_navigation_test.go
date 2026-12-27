package app

import (
	"bytes"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"
)

func TestSettingsSelectionBackgroundSlidesAndRetargets(t *testing.T) {
	a := settingsTest(t)
	s := newNativeSettings(a)
	s.app.settingsLoaded.Set(true)
	a.settings = s
	tester := ui.NewTester(s.view, 760, 560)
	t.Cleanup(tester.Close)
	tester.MoveTo(ui.Point{X: 700, Y: 500})
	tester.Advance(time.Second)
	general, hasGeneral := tester.Find(settingsText("general"))
	about, hasAbout := tester.Find(settingsText("about"))
	if !hasGeneral || !hasAbout || about.Y-general.Y != float32(settingsTabIndex("about")*(34+4)+2*12) {
		t.Fatalf("unexpected sidebar spacing: general=%+v about=%+v", general, about)
	}
	// Sample the empty trailing inset, clear of the text and rounded corners.
	x := int(general.X + general.W - settingsRowInset)
	selected := tester.Image().RGBAAt(x, int(general.Center().Y))
	if selected == tester.Image().RGBAAt(x, int(about.Center().Y)) {
		t.Fatal("selected and unselected tabs have the same background")
	}
	selectionTop := func() int {
		pixels := tester.Image()
		for y := int(general.Y); y < pixels.Bounds().Max.Y; y++ {
			if pixels.RGBAAt(x, y) == selected {
				return y
			}
		}
		t.Fatal("selection background disappeared")
		return -1
	}
	start := selectionTop()
	aboutTop := start + int(about.Y-general.Y)
	a.selectSettingsTab("about")
	if selectionTop() != start {
		t.Fatal("selection jumped instead of starting at its current position")
	}
	tester.Advance(80 * time.Millisecond)
	mid := selectionTop()
	if mid <= start || mid >= aboutTop {
		t.Fatal("selection did not move through an intermediate position")
	}
	a.selectSettingsTab("general")
	tester.Frame()
	if next := selectionTop(); next < mid-20 || next > mid+40 {
		t.Fatal("interrupted selection jumped to a different position")
	}
	tester.Advance(time.Second)
	if selectionTop() != start {
		t.Fatal("selection did not settle at the new target")
	}
	tester.SetPreferences(ui.Preferences{ReduceMotion: true, TextScale: 1})
	a.selectSettingsTab("about")
	tester.Frame()
	if selectionTop() != aboutTop {
		t.Fatal("reduced motion did not switch selection immediately")
	}
}

func TestSettingsSidebarFitsMinimumWindow(t *testing.T) {
	a := settingsTest(t)
	a.settingsTab = "appearance"
	a.settingsLoaded.Set(true)
	settings := newNativeSettings(a)
	tester := ui.NewTester(settings.view, 760, 560)
	t.Cleanup(tester.Close)
	bar := ui.TitleBar{Height: 52, Bottom: 34, Left: 82}
	tester.SetTitleBar(bar)
	checkTitle := func() {
		t.Helper()
		title := settingsText("settingsTitle")
		_, visible := tester.AccessByRole(ui.RoleText, title)
		_, labeled := tester.AccessByRole(ui.RoleTabList, title)
		if visible || !labeled {
			t.Fatal("Settings should only label the tab list in the sidebar")
		}
	}
	checkTitle()
	name, ok := tester.Find("NewsNext")
	general, found := tester.Find(settingsText("general"))
	if !ok || !found || name.Y+name.H > general.Y {
		t.Fatal("the default sidebar did not show the app above the tabs")
	}
	if gap := name.Y - settingsRowInset - 56 - bar.Bottom; gap != settingsPageInset {
		t.Fatalf("unexpected gap below the window controls: %v", gap)
	}
	tester.Resize(720, 420)
	a.settingsSnapshot.Update(func(state *settingsSnapshot) { state.Settings.Appearance.FontSize = 24 })
	tester.Frame()
	checkTitle()
	about, ok := tester.Find(settingsText("about"))
	if !ok || about.Y+about.H > 420-uiInsetShell || tester.HasText(settingsText("appTagline")) {
		t.Fatalf("compact sidebar did not leave room for the last tab: %+v", about)
	}
	if err := tester.Click(settingsText("about")); err != nil {
		t.Fatal(err)
	}
	name, ok = tester.Find("NewsNext")
	if !ok || name.X < about.X+about.W || !tester.HasText(settingsText("appTagline")) {
		t.Fatal("compact About lost the app identity")
	}
	tester.Resize(760, 560)
	a.settingsSnapshot.Update(func(state *settingsSnapshot) { state.Settings.Appearance.FontSize = 16 })
	tester.Frame()
	if !tester.HasText(settingsText("appVersion")) || settingsTabs[settings.tab.Peek()].id != "about" {
		t.Fatal("resizing did not restore the expanded sidebar and About version row")
	}
}

func TestSettingsSegmentsMoveAndResizeSharedBackground(t *testing.T) {
	a := settingsTest(t)
	selected := ui.NewSignal("short")
	tester := ui.NewTester(func() {
		c := ui.Current()
		c.SetTheme(a.settingsTheme(false))
		settingsSegments("test-segments", []string{"short", "long"}, []string{"Short", "Much longer option"}, selected.Get, selected.Set)
	}, 600, 60)
	t.Cleanup(tester.Close)
	tester.MoveTo(ui.Point{X: 590, Y: 50})
	tester.Advance(time.Second)
	accent := a.settingsTheme(false).Accent
	bounds := func() (int, int) {
		left, right := -1, -1
		for x := 0; x < 600; x++ {
			pixel := tester.Image().RGBAAt(x, 10)
			if pixel.R == accent.R && pixel.G == accent.G && pixel.B == accent.B {
				if left < 0 {
					left = x
				}
				right = x
			}
		}
		if left < 0 {
			t.Fatal("selected segment background disappeared")
		}
		return left, right
	}
	startLeft, startRight := bounds()
	initialPixels := append([]byte(nil), tester.Image().Pix...)
	selected.Set("long")
	if !bytes.Equal(initialPixels, tester.Image().Pix) {
		t.Fatal("segment colors changed before the background started moving")
	}
	tester.Advance(80 * time.Millisecond)
	midLeft, midRight := bounds()
	tester.Advance(time.Second)
	endLeft, endRight := bounds()
	if !(startLeft < midLeft && midLeft < endLeft && startRight < midRight && midRight < endRight) {
		t.Fatal("segment background did not move and resize through intermediate positions")
	}
	if endRight-endLeft <= startRight-startLeft {
		t.Fatal("background did not fit the longer option")
	}
	tester.SetPreferences(ui.Preferences{ReduceMotion: true, TextScale: 1})
	selected.Set("short")
	tester.Frame()
	left, right := bounds()
	if left != startLeft || right != startRight {
		t.Fatal("reduced motion did not restore the first segment immediately")
	}
}
