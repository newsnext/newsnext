package main

import (
	"testing"

	"github.com/egoist/mygo/ui"
)

func TestSettingsShortcutRecordingInOwnTab(t *testing.T) {
	a := settingsTest(t)
	search, layer := "Mod+K", "Space"
	s := &nativeSettings{app: a, loaded: true, rpc: nativeRPC{backend: "test"}}
	a.settings = s
	s.snapshot.Settings.Shortcuts = map[string]*string{"search": &search, "toggleNextLayer": &layer}
	tester := ui.NewTester(s.view, 760, 560)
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
	if s.recording != "search" || !tester.HasText(settingsText("recordingShortcut")) {
		t.Fatal("shortcut recording did not remain active in its own tab")
	}
	tester.Key(0, ui.KeyEscape)
	if s.recording != "" || a.settingsTab != "shortcuts" {
		t.Fatal("Escape did not cancel shortcut recording in place")
	}
	if err := tester.Click(settingsShortcutLabel(search)); err != nil {
		t.Fatal(err)
	}
	if err := tester.Click(settingsText("general")); err != nil {
		t.Fatal(err)
	}
	if s.recording != "" || tester.HasText(settingsText("keyboardShortcutsDescription")) {
		t.Fatal("leaving Shortcuts retained recording or its controls")
	}
}
