package main

import (
	"encoding/json"
	"errors"
	"image/png"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
	"newsnext/desktop/internal/protocol"
	"newsnext/desktop/locales"
)

func settingsTest(t *testing.T) (*desktopApp, *ui.Tester) {
	t.Helper()
	a := &desktopApp{zoom: 1, connection: protocol.Connection{Root: t.TempDir()}}
	return a, ui.NewTester(a.settingsView, 560, 560)
}

// Zoom buttons clamp to the supported range, reset and persist the user's choice.
func TestSettingsZoomControls(t *testing.T) {
	a, view := settingsTest(t)
	tx := locales.In("")
	for range 15 {
		if err := view.Click(tx.ZoomIn()); err != nil {
			t.Fatal(err)
		}
	}
	if a.zoom != 2 {
		t.Fatalf("zoom exceeded upper limit: %v", a.zoom)
	}
	for range 20 {
		if err := view.Click(tx.ZoomOut()); err != nil {
			t.Fatal(err)
		}
	}
	if a.zoom != .5 {
		t.Fatalf("zoom exceeded lower limit: %v", a.zoom)
	}
	if err := view.Click(tx.Reset()); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(a.connection.Root, "runtime", "desktop", "window.json"))
	var stored preferences
	if err != nil || json.Unmarshal(data, &stored) != nil || stored.Zoom != 1 || a.zoom != 1 {
		t.Fatalf("reset was not persisted: %s, %v", data, err)
	}
}

// Repeated install clicks launch one operation, and a failed installation can be retried.
func TestSettingsInstallRetry(t *testing.T) {
	oldInstall, oldMain := installCLICommand, settingsMain
	defer func() { installCLICommand, settingsMain = oldInstall, oldMain }()
	callbacks := make(chan func(), 1)
	installCLICommand = func(string, string) (string, error) { return "", errors.New("Install failed") }
	settingsMain = func(fn func()) { callbacks <- fn }
	a, view := settingsTest(t)
	tx := locales.In("")
	if err := view.Click(tx.InstallCLI()); err != nil {
		t.Fatal(err)
	}
	first := <-callbacks
	// A second invocation is rejected even when it comes from the app menu.
	if a.installCLI() {
		t.Fatal("duplicate installation was accepted")
	}
	if !a.settingsInstalling {
		t.Fatal("installation did not enter pending state")
	}
	select {
	case <-callbacks:
		t.Fatal("duplicate installation was started")
	default:
	}
	first()
	view.Frame()
	if a.settingsInstalling || a.settingsMessage != "Install failed" {
		t.Fatal("installation failure was not reported")
	}
	installCLICommand = func(string, string) (string, error) { return "/tmp/newsnext", nil }
	if err := view.Click(tx.InstallCLI()); err != nil {
		t.Fatal(err)
	}
	(<-callbacks)()
	view.Frame()
	if a.settingsInstalling || a.settingsMessage != "" || a.settingsInstallPath != "/tmp/newsnext" {
		t.Fatal("installation retry did not succeed")
	}
}

// Close shortcuts invoke the settings window's close operation after keyboard input.
func TestSettingsCloseKeys(t *testing.T) {
	oldClose := closeSettingsWindow
	defer func() { closeSettingsWindow = oldClose }()
	closed := 0
	closeSettingsWindow = func(*mygo.Window) { closed++ }
	_, view := settingsTest(t)
	view.Key(ui.Cmd, ui.KeyW)
	view.Key(0, ui.KeyEscape)
	if closed != 2 {
		t.Fatalf("close shortcuts invoked %d times", closed)
	}
}

// Checking updates raises the App once, and no new updater opens during shutdown.
func TestSettingsCheckUpdates(t *testing.T) {
	oldCheck, oldFront := checkForUpdates, bringAppForward
	defer func() { checkForUpdates, bringAppForward = oldCheck, oldFront }()
	checks, focused := 0, 0
	checkForUpdates = func() { checks++ }
	bringAppForward = func() { focused++ }
	a, view := settingsTest(t)
	if err := view.Click(locales.In("").CheckForUpdates()); err != nil {
		t.Fatal(err)
	}
	a.quitting = true
	if err := view.Click(locales.In("").CheckForUpdates()); err != nil {
		t.Fatal(err)
	}
	if checks != 1 || focused != 1 {
		t.Fatalf("update checks %d, focus requests %d", checks, focused)
	}
}

// Render the actual native view for visual inspection without launching an App.
func TestSettingsSnapshots(t *testing.T) {
	directory := os.Getenv("NEWSNEXT_SETTINGS_SHOTS")
	if directory == "" {
		t.Skip("set NEWSNEXT_SETTINGS_SHOTS to render native settings")
	}
	if err := os.MkdirAll(directory, 0o700); err != nil {
		t.Fatal(err)
	}
	for _, language := range []string{"en", "zh-Hans", "zh-Hant"} {
		for _, dark := range []bool{false, true} {
			a, view := settingsTest(t)
			a.updatesAvailable = true
			view.SetLocale(language)
			view.SetDark(dark)
			view.Advance(time.Second)
			name := language + "-light.png"
			if dark {
				name = language + "-dark.png"
			}
			file, err := os.Create(filepath.Join(directory, name))
			if err != nil {
				t.Fatal(err)
			}
			err = png.Encode(file, view.Image())
			file.Close()
			if err != nil {
				t.Fatal(err)
			}
		}
	}
}
