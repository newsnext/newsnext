package app

import "github.com/egoist/mygo"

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

func (settings *nativeSettings) openFolder(path string, err error) {
	if err == nil {
		err = mygo.Shell.OpenPath(path)
	}
	if err != nil {
		settingsMain(func() {
			if settings.app.settings == settings {
				settings.error.Set(err.Error())
			}
		})
	}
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
