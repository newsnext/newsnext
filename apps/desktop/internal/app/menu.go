package app

import (
	"runtime"

	"github.com/egoist/mygo"
	"newsnext/desktop/internal/app/locales"
)

func item(label, accelerator string, action func()) *mygo.MenuItem {
	return &mygo.MenuItem{Label: label, Accelerator: accelerator, Click: func(_ *mygo.MenuItem, _ *mygo.Window) { action() }}
}

func (a *desktopApp) makeMenu() {
	appItems := []*mygo.MenuItem{item(locales.AboutMenu(), "", a.showAbout), mygo.Separator(), item(locales.SettingsMenu(), "CmdOrCtrl+,", a.showSettings), item(locales.InstallCLIMenu(), "", func() { a.selectSettingsTab("developer"); a.showSettings(); a.installCLI() })}
	if runtime.GOOS == "darwin" {
		appItems = append(appItems, mygo.Separator(), &mygo.MenuItem{Role: mygo.RoleServices}, mygo.Separator(), &mygo.MenuItem{Role: mygo.RoleHide}, &mygo.MenuItem{Role: mygo.RoleHideOthers}, &mygo.MenuItem{Role: mygo.RoleUnhide})
	}
	appItems = append(appItems, mygo.Separator(), item(locales.QuitMenu(), "CmdOrCtrl+Q", func() { a.quit() }))
	mygo.App.SetMenu(mygo.NewMenu([]*mygo.MenuItem{
		{Label: "NewsNext", Submenu: appItems},
		{Label: locales.FileMenu(), Submenu: []*mygo.MenuItem{item(locales.OpenBrowser(), "", a.openBrowser), mygo.Separator(), {Role: mygo.RoleClose}}},
		{Role: mygo.RoleEditMenu},
		{Label: locales.ViewMenu(), Submenu: []*mygo.MenuItem{
			item(locales.ConsoleTitle(), "CmdOrCtrl+2", a.showConsole),
			item(locales.Reload(), "CmdOrCtrl+R", func() {
				if w := a.mainWindow; w != nil && w.IsFocused() && a.backendState == "ready" {
					w.Page().Reload()
					return
				}
				if a.settingsWindow != nil && a.settingsWindow.IsFocused() {
					if a.backendState == "failed" {
						a.startBackend()
					} else {
						a.startSettingsSession()
					}
					return
				}
				if a.backendState == "failed" {
					a.startBackend()
				}
			}), mygo.Separator(), item(locales.RestartServer(), "", a.restartBackend),
		}},
		{Label: locales.WindowMenu(), Role: mygo.RoleWindowMenu, Submenu: []*mygo.MenuItem{
			{Role: mygo.RoleMinimize}, {Role: mygo.RoleZoom}, mygo.Separator(), item(locales.OpenApp(), "CmdOrCtrl+1", a.openMain), {Role: mygo.RoleFront},
		}},
	}))
}
