package app

import (
	"errors"

	"github.com/egoist/mygo"
)

var settingsMain = mygo.RunOnMain
var installCLICommand = installCommandLineTool

type cliInstallation struct {
	installing    bool
	path, message string
}

func (a *desktopApp) refreshCLIInstallation() {
	state := a.cliInstallation.Peek()
	if state.installing {
		return
	}
	state.path = installedCommandLineTool(a.resources, "")
	if state.path != "" {
		state.message = ""
	}
	a.cliInstallation.Set(state)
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
	if a.quitting || a.cliInstallation.Peek().installing {
		return false
	}
	a.cliInstallation.Set(cliInstallation{installing: true})
	go func() {
		path, err := installCLICommand(a.resources, "")
		settingsMain(func() {
			if a.quitting {
				return
			}
			if err != nil {
				a.cliInstallation.Set(cliInstallation{message: err.Error()})
			} else {
				a.cliInstallation.Set(cliInstallation{path: path})
			}
		})
	}()
	return true
}
