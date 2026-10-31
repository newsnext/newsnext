package main

import "slices"

var settingsTabIDs = []string{"general", "appearance", "sources", "connections", "data"}

func validSettingsTab(id string) bool { return slices.Contains(settingsTabIDs, id) }

var showSettingsMainWindow = func(a *desktopApp) { a.showWindow() }

// Keep requests pending until the Web dialog acknowledges opening, including startup.
func (a *desktopApp) showSettings() {
	if a.quitting {
		return
	}
	if !validSettingsTab(a.settingsTab) {
		a.settingsTab = "general"
	}
	a.settingsRequested = true
	showSettingsMainWindow(a)
	a.emitSettingsRequest()
}

func (a *desktopApp) emitSettingsRequest() {
	if a.settingsRequested && a.window != nil && a.state == "ready" && !a.quitting {
		_ = DesktopSettingsRequested.Emit(a.window, a.settingsTab)
	}
}
