package app

import (
	"errors"

	"github.com/egoist/mygo"
)

var settingsMain = mygo.RunOnMain
var installCLICommand = installCommandLineTool

func (a *desktopApp) refreshCLIInstallation() {
	if !a.settingsInstalling {
		a.settingsInstallPath = installedCommandLineTool(a.resources, "")
		if a.settingsInstallPath != "" {
			a.settingsMessage = ""
		}
	}
}

func (a *desktopApp) openSettingsFolder(folder string) error {
	var path string
	switch folder {
	case "configuration":
		path = a.root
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

func (a *desktopApp) installCLI() bool {
	if a.settingsInstalling || a.quitting {
		return false
	}
	a.settingsInstalling = true
	a.settingsMessage = ""
	a.settingsInstallPath = ""
	a.invalidateSettings()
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
			a.invalidateSettings()
		})
	}()
	return true
}
