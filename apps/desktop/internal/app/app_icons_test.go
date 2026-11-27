package app

import (
	"bytes"
	"context"
	"errors"
	"testing"

	"github.com/egoist/mygo/ui"
)

func TestAppIconColorRequiresApplicationPage(t *testing.T) {
	d := &Desktop{settingsTest(t)}
	if err := d.SetIconColor(context.Background(), "blue", 1); err == nil || d.app.iconColor != "" {
		t.Fatal("unowned caller changed the app icon")
	}
}

func TestAppIconSelection(t *testing.T) {
	oldApply := applyAppIcon
	defer func() { applyAppIcon = oldApply }()
	var applied []byte
	applyAppIcon = func(_ *desktopApp, png []byte) error { applied = png; return nil }
	a := settingsTest(t)
	if err := a.syncIconColor("blue", 2); err != nil {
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
	if err := a.syncIconColor("cyan", 3); err != nil {
		t.Fatal(err)
	}
	if a.selectedIconColor() != "cyan" || !bytes.Equal(applied, appIcon("cyan").PNG) {
		t.Fatal("selecting cyan did not change the icon")
	}
	if a.settingsTheme(true).Accent != ui.Hex(appIcon("cyan").Hex) {
		t.Fatal("settings accent did not update after changing the icon")
	}
	if err := a.syncIconColor("blue", 2); err != nil || a.selectedIconColor() != "cyan" {
		t.Fatal("an older shared snapshot replaced the native icon")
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
	if err := a.syncIconColor("blue", 2); err == nil {
		t.Fatal("failed icon change succeeded")
	}
	if a.selectedIconColor() != "red" || !bytes.Equal(applied, appIcon("red").PNG) {
		t.Fatal("a failed icon change did not restore the previous icon")
	}
	fail = false
	if err := a.syncIconColor("blue", 2); err != nil {
		t.Fatal(err)
	}
	if a.selectedIconColor() != "blue" {
		t.Fatal("retry did not change the icon")
	}
	if err := a.syncIconColor("../../other", 3); err == nil || a.selectedIconColor() != "blue" {
		t.Fatal("invalid shared icon color replaced the applied icon")
	}
}

func TestAppIconFailedRestoreDoesNotSuppressRetry(t *testing.T) {
	oldApply := applyAppIcon
	defer func() { applyAppIcon = oldApply }()
	failed, calls := true, 0
	applyAppIcon = func(_ *desktopApp, _ []byte) error {
		calls++
		if failed {
			return errors.New("Icon unavailable")
		}
		return nil
	}
	a := settingsTest(t)
	if err := a.syncIconColor("red", 2); err == nil {
		t.Fatal("failed icon change succeeded")
	}
	failed = false
	if err := a.syncIconColor("red", 2); err != nil || calls != 3 {
		t.Fatal("failed restoration suppressed a retry of the confirmed icon")
	}
}

func TestNativeIconUsesConfirmedSettingsWithoutMainPage(t *testing.T) {
	oldApply := applyAppIcon
	defer func() { applyAppIcon = oldApply }()
	var applied []byte
	applyAppIcon = func(_ *desktopApp, png []byte) error { applied = png; return nil }
	a := settingsTest(t)
	for index, color := range []string{"purple", "red"} {
		var state settingsSnapshot
		state.Revision = uint64(index + 4)
		state.Settings.Appearance.AppIconColor = color
		state.Settings.Desktop.Zoom = 1.4
		if err := a.receiveSharedSettings(state); err != nil {
			t.Fatal(err)
		}
		if a.window != nil || a.zoom != 1.4 || a.selectedIconColor() != color || !bytes.Equal(applied, appIcon(color).PNG) {
			t.Fatal("native settings required a main page or ignored confirmed state")
		}
	}
}
