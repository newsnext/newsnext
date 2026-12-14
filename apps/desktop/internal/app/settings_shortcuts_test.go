package app

import (
	"bytes"
	"image"
	"image/draw"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"
)

func TestSettingsSaveKeepsContentVisibleAndLocked(t *testing.T) {
	a := settingsTest(t)
	a.settingsTab = "shortcuts"
	search, layer := "Mod+K", "Space"
	s := newNativeSettings(a)
	s.app.settingsLoaded.Set(true)
	s.rpc.Set(nativeRPC{backend: "test"})
	a.settings = s
	s.app.settingsSnapshot.Update(func(state *settingsSnapshot) {
		state.Settings.Shortcuts = map[string]*string{"search": &search, "toggleNextLayer": &layer}
	})
	tester := ui.NewTester(s.view, 760, 560)
	t.Cleanup(tester.Close)
	tester.MoveTo(ui.Point{X: 700, Y: 500})
	tester.Advance(time.Second)
	description, ok := tester.Find(settingsText("keyboardShortcutsDescription"))
	if !ok {
		t.Fatal("shortcut description is missing")
	}
	bounds := image.Rect(int(description.X), int(description.Y), int(description.X+description.W), int(description.Y+description.H))
	pixels := func() []byte {
		crop := image.NewRGBA(image.Rect(0, 0, bounds.Dx(), bounds.Dy()))
		draw.Draw(crop, crop.Bounds(), tester.Image(), bounds.Min, draw.Src)
		return crop.Pix
	}
	idle := pixels()
	s.busy.Set(true)
	tester.Frame()
	tester.Advance(time.Second)
	if !bytes.Equal(idle, pixels()) {
		t.Fatal("saving changed the settings content's opacity")
	}
	button, ok := tester.Find(settingsShortcutLabel(search))
	if !ok {
		t.Fatal("shortcut button disappeared during save")
	}
	tester.ClickAt(ui.Point{X: button.X + button.W/2, Y: button.Y + button.H/2})
	if s.recording.Peek() != "" {
		t.Fatal("saving allowed a second shortcut edit")
	}
	s.busy.Set(false)
	s.rpc.Set(nativeRPC{})
	tester.Frame()
	tester.Advance(time.Second)
	if bytes.Equal(idle, pixels()) {
		t.Fatal("unavailable settings no longer show their disabled state")
	}
	s.rpc.Set(nativeRPC{backend: "test"})
	tester.Frame()
	if err := tester.Click(settingsShortcutLabel(search)); err != nil {
		t.Fatal(err)
	}
	if s.recording.Peek() != "search" {
		t.Fatal("shortcut editing did not resume after save")
	}
}

func TestSettingsShortcutRecordingInOwnTab(t *testing.T) {
	a := settingsTest(t)
	search, layer := "Mod+K", "Space"
	s := newNativeSettings(a)
	s.app.settingsLoaded.Set(true)
	s.rpc.Set(nativeRPC{backend: "test"})
	a.settings = s
	s.app.settingsSnapshot.Update(func(state *settingsSnapshot) {
		state.Settings.Shortcuts = map[string]*string{"search": &search, "toggleNextLayer": &layer}
	})
	tester := ui.NewTester(s.view, 760, 560)
	t.Cleanup(tester.Close)
	if tester.HasText(settingsText("keyboardShortcutsDescription")) {
		t.Fatal("General still showed shortcut controls")
	}
	if err := tester.Click(settingsText("shortcuts")); err != nil {
		t.Fatal(err)
	}
	if a.settingsTab != "shortcuts" || !tester.HasText(settingsText("keyboardShortcutsDescription")) || tester.HasText(settingsText("languageDescription")) {
		t.Fatal("Shortcuts did not render as its own settings tab")
	}
	if err := tester.Click(settingsShortcutLabel(search)); err != nil {
		t.Fatal(err)
	}
	tester.Frame()
	if s.recording.Peek() != "search" || !tester.HasText(settingsText("recordingShortcut")) {
		t.Fatal("shortcut recording did not remain active in its own tab")
	}
	tester.Key(0, ui.KeyEscape)
	if s.recording.Peek() != "" || a.settingsTab != "shortcuts" {
		t.Fatal("Escape did not cancel shortcut recording in place")
	}
	if err := tester.Click(settingsShortcutLabel(search)); err != nil {
		t.Fatal(err)
	}
	if err := tester.Click(settingsText("general")); err != nil {
		t.Fatal(err)
	}
	if s.recording.Peek() != "" || tester.HasText(settingsText("keyboardShortcutsDescription")) {
		t.Fatal("leaving Shortcuts retained recording or its controls")
	}
}
