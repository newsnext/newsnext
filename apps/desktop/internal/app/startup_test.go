package app

import (
	"errors"
	daemonruntime "newsnext/server/runtime"
	"os"
	"path/filepath"
	"testing"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

func stubLoginStartup(t *testing.T, login bool) {
	t.Helper()
	previousGet, previousSet, previousWas := getOpenAtLogin, setOpenAtLogin, wasOpenedAtLogin
	t.Cleanup(func() { getOpenAtLogin, setOpenAtLogin, wasOpenedAtLogin = previousGet, previousSet, previousWas })
	getOpenAtLogin = func() bool { return true }
	wasOpenedAtLogin = func() bool { return login }
}

func TestSilentStartupModes(t *testing.T) {
	for _, mode := range []string{"off", "login", "always"} {
		for _, login := range []bool{false, true} {
			for _, route := range []string{"", "/settings/general", "/rss?add_feed=https://example.com/feed", "/board/example"} {
				t.Run(mode+"/"+map[bool]string{false: "manual", true: "login"}[login]+route, func(t *testing.T) {
					stubLoginStartup(t, login)
					a := &desktopApp{root: t.TempDir(), requested: true, deepLinkScheme: "newsnext-dev"}
					if err := a.setSilentStart(mode); err != nil {
						t.Fatal(err)
					}
					if route != "" {
						a.prepareDeepLinks([]string{"newsnext-dev://" + route})
					}
					before := a.requested
					if err := a.initializeStartup(); err != nil {
						t.Fatal(err)
					}
					want := before
					if route == "" && (mode == "always" || mode == "login" && login) {
						want = false
					}
					if a.requested != want || a.startup.SilentStart != mode {
						t.Fatalf("requested = %v, want %v; mode = %q", a.requested, want, a.startup.SilentStart)
					}
					if route == "/settings/general" && !a.settingsRequested {
						t.Fatal("silent startup suppressed settings navigation")
					}
				})
			}
		}
	}
}

func TestSilentStartupResumesAfterServerStop(t *testing.T) {
	for _, login := range []bool{false, true} {
		t.Run(map[bool]string{false: "manual", true: "login"}[login], func(t *testing.T) {
			stubLoginStartup(t, login)
			root := t.TempDir()
			instance, err := claimDesktop(root)
			if err != nil {
				t.Fatal(err)
			}
			defer instance.close()
			a := &desktopApp{root: root, instance: instance, requested: true}
			if err := a.setSilentStart("always"); err != nil {
				t.Fatal(err)
			}
			os.MkdirAll(filepath.Dir(daemonruntime.PausePath(root)), 0700)
			if err := os.WriteFile(daemonruntime.PausePath(root), []byte("paused"), 0600); err != nil {
				t.Fatal(err)
			}
			if err := a.initializeStartup(); err != nil {
				t.Fatal(err)
			}
			if _, err := os.Stat(daemonruntime.PausePath(root)); !errors.Is(err, os.ErrNotExist) || a.requested {
				t.Fatalf("silent startup failed to resume the paused backend: %v", err)
			}
		})
	}
}

func TestStartupSettingsFailuresPreserveConfirmedState(t *testing.T) {
	stubLoginStartup(t, false)
	a := &desktopApp{root: t.TempDir(), requested: true}
	if err := a.initializeStartup(); err != nil || a.startup.SilentStart != "off" || !a.requested {
		t.Fatal("missing startup settings did not default to visible startup", err)
	}
	if err := a.setSilentStart("invalid"); err == nil || a.startup.SilentStart != "off" {
		t.Fatal("invalid startup mode was accepted")
	}
	// A failed atomic replacement must not confirm an unsaved preference.
	if err := os.Mkdir(filepath.Join(a.root, "startup.json"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := a.setSilentStart("always"); err == nil || a.startup.SilentStart != "off" {
		t.Fatal("failed startup write changed the confirmed value")
	}
	setOpenAtLogin = func(bool) error { return errors.New("registration failed") }
	getOpenAtLogin = func() bool { return false }
	a.openAtLogin = false
	if err := a.setOpenAtLogin(true); err == nil || a.openAtLogin {
		t.Fatal("failed login registration changed the confirmed value")
	}
}

func TestStartupSettingsRejectIncompleteAndInvalidFiles(t *testing.T) {
	stubLoginStartup(t, false)
	for _, data := range []string{`{}`, `{"silentStart":"invalid"}`, `{"silentStart":true}`, `{"silentStart":"always",`} {
		t.Run(data, func(t *testing.T) {
			a := &desktopApp{root: t.TempDir(), requested: true}
			if err := os.WriteFile(filepath.Join(a.root, "startup.json"), []byte(data), 0600); err != nil {
				t.Fatal(err)
			}
			if err := a.initializeStartup(); err == nil || a.startup.SilentStart != "off" || !a.requested {
				t.Fatal("invalid settings were adopted or suppressed the startup window", err)
			}
		})
	}
}

func TestStartupSettingsControls(t *testing.T) {
	stubLoginStartup(t, false)
	enabled := false
	getOpenAtLogin = func() bool { return enabled }
	setOpenAtLogin = func(value bool) error { enabled = value; return nil }
	a := newDesktopApp()
	a.root = t.TempDir()
	if err := a.initializeStartup(); err != nil {
		t.Fatal(err)
	}
	settings := newNativeSettings(a)
	tester := ui.NewTester(func() {
		ui.Column().Style(s.Width(s.Fill), s.Height(s.Fill)).Children(func() { settings.generalView() })
	}, 560, 560)
	t.Cleanup(tester.Close)
	clickLoginSwitch := func() {
		t.Helper()
		r, ok := tester.Find(settingsText("openAtLogin"))
		if !ok {
			t.Fatal("login switch row is missing")
		}
		tester.ClickAt(ui.Point{X: 528, Y: r.Y + r.H/2})
	}
	clickLoginSwitch()
	if !enabled || !a.openAtLogin {
		t.Fatal("login switch did not confirm OS registration")
	}
	currentLabel := "silentStartOff"
	for _, option := range []struct{ mode, label string }{
		{"login", "silentStartAtLogin"},
		{"always", "silentStartAlways"},
		{"off", "silentStartOff"},
	} {
		if err := tester.Click(settingsText(currentLabel)); err != nil {
			t.Fatal(err)
		}
		if err := tester.Click(settingsText(option.label)); err != nil {
			t.Fatal(err)
		}
		if a.startup.SilentStart != option.mode || settings.startupError.Peek() != "" {
			t.Fatalf("startup picker failed to save %s: %s", option.mode, settings.startupError.Peek())
		}
		currentLabel = option.label
	}
	setOpenAtLogin = func(bool) error { return errors.New("registration unavailable") }
	clickLoginSwitch()
	if !tester.HasText("registration unavailable") || !a.openAtLogin {
		t.Fatal("registration failure did not retain the confirmed switch with inline feedback")
	}
}
