package main

import (
	"os"
	"path/filepath"
	"runtime"

	"github.com/egoist/mygo"
	"newsnext/desktop/src/locales"
)

func (a *desktopApp) serverMenuItems() (*mygo.MenuItem, *mygo.MenuItem) {
	status := locales.BackendStopped()
	switch a.backendState {
	case "ready":
		status = locales.Running()
	case "starting":
		status = locales.Starting()
	case "restarting":
		status = locales.Restarting()
	}
	// This replaces the owned Go server process, including while it is healthy.
	restart := item(locales.RestartServer(), "", a.startBackend)
	restart.Disabled = a.backendBusy()
	return &mygo.MenuItem{Label: locales.ServerStatus(status), Disabled: true}, restart
}

func (a *desktopApp) makeTray() {
	if a.tray != nil || a.instance != nil && !a.instance.owns() {
		return
	}
	a.appIconMenuItem = nil
	icon := appIcon(a.selectedIconColor()).PNG
	if runtime.GOOS == "darwin" {
		var err error
		icon, err = os.ReadFile(filepath.Join(a.resources, "tray.png"))
		if err != nil {
			a.report(err)
			return
		}
	}
	var err error
	name, version := mygo.App.Name(), mygo.App.Version()
	header := item(name, "", a.showWindow)
	header.Icon, err = mygo.NewMenuIcon(appIcon(a.selectedIconColor()).PNG, false)
	a.appIconMenuItem = header
	if err != nil {
		a.report(err)
	}
	status, restart := a.serverMenuItems()
	items := []*mygo.MenuItem{
		header, status, restart,
		mygo.Separator(),
		item(locales.OpenBrowser(), "", a.openBrowser),
		item(locales.SettingsMenu(), "CmdOrCtrl+,", a.showSettings),
		item(locales.CheckForUpdates(), "", a.checkUpdates),
		mygo.Separator(),
		item(locales.QuitMenu(), "CmdOrCtrl+Q", func() { a.quit(true) }),
	}
	tooltip := name + " " + version + "\n" + status.Label
	if a.backendError != "" {
		tooltip += "\n" + a.backendError
	}
	a.tray, err = mygo.NewTray(mygo.TrayOptions{ID: "newsnext", Icon: icon, IconIsTemplate: runtime.GOOS == "darwin", ToolTip: tooltip, Menu: mygo.NewMenu(items)})
	if err != nil {
		a.report(err)
		return
	}
	a.tray.OnClick(a.showWindow)
}

func (a *desktopApp) refreshTray() {
	if !mygo.App.IsReady() {
		return
	}
	a.makeMenu()
	if a.tray != nil {
		a.tray.Destroy()
		a.tray = nil
	}
	a.makeTray()
}
