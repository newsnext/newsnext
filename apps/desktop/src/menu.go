package main

import (
	"runtime"

	"github.com/egoist/mygo"
	"newsnext/desktop/src/locales"
)

func item(label, accelerator string, action func()) *mygo.MenuItem {
	return &mygo.MenuItem{Label: label, Accelerator: accelerator, Click: func(_ *mygo.MenuItem, _ *mygo.Window) { action() }}
}

func (a *desktopApp) openBrowser() {
	if a.peek != nil && (a.settingsWindow == nil || !a.settingsWindow.IsFocused()) {
		a.peek.openExternal()
		return
	}
	if a.connection.Backend != "" {
		address := a.connection.Backend
		if browserURL(a.connection.Frontend) {
			address = a.connection.Frontend
		}
		go mygo.Shell.OpenExternal(address)
	}
}

func (a *desktopApp) syncPeekMenu() {
	enabled := a.peek != nil && (a.settingsWindow == nil || !a.settingsWindow.IsFocused())
	for _, entry := range a.peekMenuItems {
		entry.SetEnabled(enabled)
	}
}

func (a *desktopApp) makeMenu() {
	changeZoom := func(value float64) {
		if err := a.setZoom(value); err != nil {
			a.report(err)
		}
	}
	appItems := []*mygo.MenuItem{{Role: mygo.RoleAbout}, item(locales.CheckForUpdates(), "", a.checkUpdates), mygo.Separator(), item(locales.SettingsMenu(), "CmdOrCtrl+,", a.showSettings), item(locales.InstallCLIMenu(), "", func() { a.settingsTab = "connections"; a.showSettings(); a.installCLI() })}
	if runtime.GOOS == "darwin" {
		appItems = append(appItems, mygo.Separator(), &mygo.MenuItem{Role: mygo.RoleServices}, mygo.Separator(), &mygo.MenuItem{Role: mygo.RoleHide}, &mygo.MenuItem{Role: mygo.RoleHideOthers}, &mygo.MenuItem{Role: mygo.RoleUnhide})
	}
	appItems = append(appItems, mygo.Separator(), item(locales.QuitMenu(), "CmdOrCtrl+Q", func() { a.quit(true) }))
	closePeek := item(locales.PeekClose(), "Escape", func() {
		if a.peek != nil {
			if a.peek.addressEditing {
				a.peek.cancelAddressEdit()
			} else {
				a.peek.window.Close()
			}
		}
	})
	back := item(locales.PeekBack(), "CmdOrCtrl+[", func() {
		if a.peek != nil {
			a.peek.view.Page().GoBack()
		}
	})
	forward := item(locales.PeekForward(), "CmdOrCtrl+]", func() {
		if a.peek != nil {
			a.peek.view.Page().GoForward()
		}
	})
	a.peekMenuItems = []*mygo.MenuItem{closePeek, back, forward}
	for _, entry := range a.peekMenuItems {
		entry.Disabled = a.peek == nil
	}
	mygo.App.SetMenu(mygo.NewMenu([]*mygo.MenuItem{
		{Label: "NewsNext", Submenu: appItems},
		{Label: locales.FileMenu(), Submenu: []*mygo.MenuItem{item(locales.OpenBrowser(), "", a.openBrowser), closePeek, mygo.Separator(), {Role: mygo.RoleClose}}},
		{Role: mygo.RoleEditMenu},
		{Label: locales.ViewMenu(), Submenu: []*mygo.MenuItem{
			back, forward, mygo.Separator(),
			item(locales.Reload(), "CmdOrCtrl+R", func() {
				if a.settingsWindow != nil && a.settingsWindow.IsFocused() {
					if a.backendState == "failed" {
						a.startBackend()
					} else {
						a.startSettingsSession()
					}
					return
				}
				if a.peek != nil {
					a.peek.reload()
					return
				}
				if a.backendState == "failed" {
					a.startBackend()
					return
				}
				if a.window != nil {
					a.waitForRender()
					a.window.Page().Reload()
				}
			}), mygo.Separator(),
			item(locales.ActualSize(), "CmdOrCtrl+0", func() { changeZoom(1) }),
			item(locales.ZoomIn(), "CmdOrCtrl++", func() { changeZoom(a.zoom + .1) }),
			item(locales.ZoomOut(), "CmdOrCtrl+-", func() { changeZoom(a.zoom - .1) }), mygo.Separator(),
			{Role: mygo.RoleToggleFullScreen}, mygo.Separator(), item(locales.RestartServer(), "", a.startBackend),
		}},
		{Label: locales.WindowMenu(), Role: mygo.RoleWindowMenu, Submenu: []*mygo.MenuItem{
			{Role: mygo.RoleMinimize}, {Role: mygo.RoleZoom}, mygo.Separator(), item(locales.ShowMain(), "CmdOrCtrl+1", a.showWindow), {Role: mygo.RoleFront},
		}},
	}))
}
