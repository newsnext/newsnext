package app

import (
	"github.com/egoist/mygo"
	"github.com/egoist/mygo/plugins/updater"
)

var checkForUpdates = updater.CheckForUpdates
var setUpdateChecks = updater.SetAutomaticChecks
var bringAppForward = func() {
	mygo.App.Dock.Show()
	mygo.App.Focus()
}

type updateChecks struct {
	available, automatic bool
}

func (a *desktopApp) useUpdater() {
	mygo.Use(updater.New(updater.Options{DisableAutomaticChecks: true}))
	mygo.App.WhenReady(func() {
		if !mygo.Updater.Enabled() {
			return
		}
		sync := func() {
			a.updateChecks.Set(updateChecks{available: true, automatic: updater.AutomaticChecks()})
		}
		updater.OnChange(sync)
		sync()
	})
}

func (a *desktopApp) checkUpdates() {
	if a.quitting {
		return
	}
	bringAppForward()
	checkForUpdates()
}

func (a *desktopApp) setAutomaticUpdateChecks(enabled bool) {
	state := a.updateChecks.Peek()
	if a.quitting || !state.available || state.automatic == enabled {
		return
	}
	setUpdateChecks(enabled)
	state.automatic = enabled
	a.updateChecks.Set(state)
}
