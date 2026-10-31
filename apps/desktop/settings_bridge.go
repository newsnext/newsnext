package main

import (
	"errors"

	"github.com/egoist/mygo"
)

type DesktopIcon struct {
	ID  string `json:"id"`
	Hex string `json:"hex"`
}
type DesktopSettings struct {
	Revision         uint64        `json:"revision"`
	Tab              string        `json:"tab"`
	OpenRequested    bool          `json:"openRequested"`
	IconColor        string        `json:"iconColor"`
	Icons            []DesktopIcon `json:"icons"`
	Installing       bool          `json:"installing"`
	InstallPath      string        `json:"installPath"`
	InstallError     string        `json:"installError"`
	UpdatesAvailable bool          `json:"updatesAvailable"`
	AutomaticUpdates bool          `json:"automaticUpdates"`
	Version          string        `json:"version"`
}

var DesktopSettingsChanged = mygo.NewEvent[DesktopSettings]("desktopSettingsChanged")
var DesktopSettingsRequested = mygo.NewEvent[string]("desktopSettingsRequested")
var settingsMain = mygo.RunOnMain
var installCLICommand = installCommandLineTool

func (a *desktopApp) desktopSettings() DesktopSettings {
	icons := make([]DesktopIcon, len(appIcons))
	for i, icon := range appIcons {
		icons[i] = DesktopIcon{icon.ID, icon.Hex}
	}
	return DesktopSettings{
		Revision:         a.settingsRevision,
		Tab:              a.settingsTab,
		OpenRequested:    a.settingsRequested,
		IconColor:        a.selectedIconColor(),
		Icons:            icons,
		Installing:       a.settingsInstalling,
		InstallPath:      a.settingsInstallPath,
		InstallError:     a.settingsMessage,
		UpdatesAvailable: a.updatesAvailable,
		AutomaticUpdates: a.updatesAutomatic,
		Version:          mygo.App.Version(),
	}
}

func (a *desktopApp) publishDesktopSettings() {
	a.settingsRevision++
	if a.window != nil {
		_ = DesktopSettingsChanged.Emit(a.window, a.desktopSettings())
	}
}

func (d *Desktop) GetSettings() DesktopSettings {
	var value DesktopSettings
	settingsMain(func() { value = d.app.desktopSettings() })
	return value
}

func (d *Desktop) SelectSettingsTab(tab string) error {
	if !validSettingsTab(tab) {
		return errors.New("unknown desktop settings tab")
	}
	settingsMain(func() { d.app.settingsTab = tab })
	return nil
}

func (d *Desktop) SetIconColor(color string) error {
	var err error
	settingsMain(func() { err = d.app.setIconColor(color) })
	return err
}

func (d *Desktop) InstallCLI() { settingsMain(func() { d.app.installCLI() }) }

func (d *Desktop) CheckUpdates() { settingsMain(d.app.checkUpdates) }

func (d *Desktop) SetAutomaticUpdates(enabled bool) {
	settingsMain(func() { d.app.setAutomaticUpdateChecks(enabled) })
}

func (d *Desktop) OpenFolder(folder string) error {
	var path string
	switch folder {
	case "configuration":
		path = d.app.connection.Root
	case "logs":
		var err error
		path, err = mygo.App.Path(mygo.PathLogs)
		if err != nil {
			return err
		}
	default:
		return errors.New("unknown desktop folder")
	}
	return mygo.Shell.OpenPath(path)
}

func (d *Desktop) SetSettingsVisible(visible bool) {
	settingsMain(func() {
		d.app.settingsVisible = visible
		if visible {
			d.app.settingsRequested = false
		}
	})
}

func (a *desktopApp) installCLI() bool {
	if a.settingsInstalling || a.quitting {
		return false
	}
	a.settingsInstalling = true
	a.settingsMessage = ""
	a.settingsInstallPath = ""
	a.publishDesktopSettings()
	go func() {
		path, err := installCLICommand(a.resources, "")
		settingsMain(func() {
			if a.quitting {
				return
			}
			a.settingsInstalling = false
			if err != nil {
				a.settingsMessage = err.Error()
			} else {
				a.settingsInstallPath = path
			}
			a.publishDesktopSettings()
		})
	}()
	return true
}
