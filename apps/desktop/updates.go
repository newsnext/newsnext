package main

import (
	"github.com/egoist/mygo"
	"github.com/egoist/mygo/plugins/updater"
	"github.com/egoist/mygo/plugins/updater/native"
)

var checkForUpdates = updater.CheckForUpdates
var setUpdateChecks = updater.SetAutomaticChecks
var bringAppForward = func() {
	mygo.App.Dock.Show()
	mygo.App.Focus()
}

func (a *desktopApp) useUpdater() {
	mygo.Use(native.New(updater.Options{DisableAutomaticChecks: true}))
	sync := func() {
		a.updatesAutomatic = updater.AutomaticChecks()
		if a.settings != nil {
			a.settings.Invalidate()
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
	if !a.updatesAvailable || a.quitting {
		return
	}
	setUpdateChecks(enabled)
	a.updatesAutomatic = enabled
}
