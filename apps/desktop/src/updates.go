package main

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

func (a *desktopApp) useUpdater() {
	mygo.Use(updater.New(updater.Options{DisableAutomaticChecks: true}))
	sync := func() {
		automatic := updater.AutomaticChecks()
		if automatic != a.updatesAutomatic {
			a.updatesAutomatic = automatic
			a.publishDesktopSettings()
		}
	}
	updater.OnChange(sync)
	mygo.App.WhenReady(func() {
		a.updatesAvailable = mygo.Updater.Enabled()
		if a.updatesAvailable {
			sync()
		}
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
	if !a.updatesAvailable || a.quitting || a.updatesAutomatic == enabled {
		return
	}
	setUpdateChecks(enabled)
	a.updatesAutomatic = enabled
	a.publishDesktopSettings()
}
