package app

import (
	"errors"
	"fmt"
	daemonruntime "newsnext/server/runtime"
	"os"
	"path/filepath"

	"github.com/MoeForge/moego/json"
	"github.com/egoist/mygo"
)

// Login registration belongs to the OS; the shell stores only its launch behavior.
// Keep this device preference outside portable Workspace settings and runtime data.
type startupPreferences struct {
	SilentStart string `json:"silentStart"`
}

var getOpenAtLogin = mygo.App.OpenAtLogin
var setOpenAtLogin = mygo.App.SetOpenAtLogin
var wasOpenedAtLogin = mygo.App.WasOpenedAtLogin

func (a *desktopApp) initializeStartup() error {
	if err := a.loadNotificationPreferences(); err != nil {
		return fmt.Errorf("read notification settings: %w", err)
	}
	a.openAtLogin = getOpenAtLogin()
	a.startup.SilentStart = "off"
	data, err := os.ReadFile(filepath.Join(a.root, "startup.json"))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("read startup settings: %w", err)
	}
	if err == nil {
		var saved startupPreferences
		if err := json.Unmarshal(data, &saved); err != nil {
			return fmt.Errorf("read startup settings: %w", err)
		}
		if !validSilentStart(saved.SilentStart) {
			return errors.New("invalid silent startup setting")
		}
		a.startup = saved
	}
	login := wasOpenedAtLogin()
	// Explicit server Stop pauses background startup until an intentional launch.
	// A new OS login is intentional too, even if it does not request a window.
	if (login || a.requested || a.settingsRequested) && a.instance != nil && a.instance.owns() {
		if err := os.Remove(daemonruntime.PausePath(a.root)); err != nil && !errors.Is(err, os.ErrNotExist) {
			return fmt.Errorf("resume at startup: %w", err)
		}
	}
	if (a.startup.SilentStart == "always" || login && a.startup.SilentStart == "login") && !a.settingsRequested && a.pendingRoute == "" {
		a.requested = false
	}
	return nil
}

func (a *desktopApp) setOpenAtLogin(enabled bool) error {
	err := setOpenAtLogin(enabled)
	a.openAtLogin = getOpenAtLogin()
	return err
}

func validSilentStart(value string) bool {
	return value == "off" || value == "login" || value == "always"
}

func (a *desktopApp) setSilentStart(value string) error {
	if !validSilentStart(value) {
		return errors.New("invalid silent startup setting")
	}
	p := startupPreferences{SilentStart: value}
	if err := a.writePreferences("startup.json", p); err != nil {
		return err
	}
	a.startup = p
	return nil
}

func (a *desktopApp) writePreferences(name string, value any) error {
	data, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return err
	}
	file, err := os.CreateTemp(a.root, "."+name+"-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	_, writeErr := file.Write(append(data, '\n'))
	if err := errors.Join(writeErr, file.Close()); err != nil {
		return err
	}
	return os.Rename(file.Name(), filepath.Join(a.root, name))
}

func (s *nativeSettings) syncStartup() {
	s.startup.Set(settingsStartup{s.app.openAtLogin, s.app.startup.SilentStart})
}

func (s *nativeSettings) startupResult(err error) {
	message := ""
	if err != nil {
		message = err.Error()
	}
	s.startupError.Set(message)
	s.syncStartup()
}
