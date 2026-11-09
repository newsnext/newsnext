package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"github.com/egoist/mygo/ui"
	"os"
	"path/filepath"
	"testing"
)

func TestAppIconSelection(t *testing.T) {
	oldApply := applyAppIcon
	defer func() { applyAppIcon = oldApply }()
	var applied []byte
	applyAppIcon = func(_ *desktopApp, png []byte) error { applied = png; return nil }
	a := settingsTest(t)
	if err := a.setIconColor("blue"); err != nil {
		t.Fatal(err)
	}
	if a.selectedIconColor() != "blue" || !bytes.Equal(applied, appIcon("blue").PNG) {
		t.Fatal("selecting blue did not apply its app icon")
	}
	for _, dark := range []bool{false, true} {
		if a.settingsTheme(dark).Accent != ui.Hex(appIcon("blue").Hex) {
			t.Fatal("settings accent did not follow the app icon")
		}
	}
	// Another selection replaces the current icon and preserves local preferences.
	if err := a.setIconColor("cyan"); err != nil {
		t.Fatal(err)
	}
	if a.selectedIconColor() != "cyan" || !bytes.Equal(applied, appIcon("cyan").PNG) {
		t.Fatal("selecting cyan did not change the icon")
	}
	if a.settingsTheme(true).Accent != ui.Hex(appIcon("cyan").Hex) {
		t.Fatal("settings accent did not update after changing the icon")
	}
	if err := a.setZoom(1.1); err != nil {
		t.Fatal(err)
	}
	reopened := &desktopApp{zoom: 1, connection: a.connection}
	reopened.loadPreferences()
	if reopened.selectedIconColor() != "cyan" || reopened.zoom != 1.1 {
		t.Fatalf("icon and zoom did not survive reopening: %s, %v", reopened.selectedIconColor(), reopened.zoom)
	}
}

func TestAppIconFailureAndRetry(t *testing.T) {
	oldApply := applyAppIcon
	defer func() { applyAppIcon = oldApply }()
	fail := true
	var applied []byte
	applyAppIcon = func(_ *desktopApp, png []byte) error {
		if fail && bytes.Equal(png, appIcon("blue").PNG) {
			return errors.New("Icon change failed")
		}
		applied = png
		return nil
	}
	a := settingsTest(t)
	if err := a.setIconColor("blue"); err == nil {
		t.Fatal("failed icon change succeeded")
	}
	if a.selectedIconColor() != "red" || !bytes.Equal(applied, appIcon("red").PNG) {
		t.Fatal("a failed icon change did not restore the previous icon")
	}
	fail = false
	if err := a.setIconColor("blue"); err != nil {
		t.Fatal(err)
	}
	if a.selectedIconColor() != "blue" {
		t.Fatal("retry did not change the icon")
	}
	// A failed preference write restores the applied icon and keeps saved state.
	path := filepath.Join(a.connection.Root, "runtime", "desktop", "window.json")
	if err := os.Mkdir(path+".tmp", 0o700); err != nil {
		t.Fatal(err)
	}
	if err := a.setIconColor("green"); err == nil {
		t.Fatal("failed preference write succeeded")
	}
	data, err := os.ReadFile(path)
	var saved preferences
	if err != nil || json.Unmarshal(data, &saved) != nil || saved.IconColor != "blue" || a.selectedIconColor() != "blue" || !bytes.Equal(applied, appIcon("blue").PNG) {
		t.Fatal("a failed preference write did not preserve the previous icon")
	}
}

func TestAppIconInvalidPreference(t *testing.T) {
	a := settingsTest(t)
	path := filepath.Join(a.connection.Root, "runtime", "desktop", "window.json")
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(`{"zoom":1.2,"iconColor":"../../other"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	a.loadPreferences()
	if a.selectedIconColor() != "red" || a.zoom != 1.2 {
		t.Fatal("invalid icon preference affected the default icon or valid zoom")
	}
}
