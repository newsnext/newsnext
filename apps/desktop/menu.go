package main

import (
	"context"
	"os"
	"path/filepath"
	"time"

	"github.com/egoist/mygo"
	"newsnext/desktop/internal/protocol"
	"newsnext/desktop/locales"
)

func item(label, accelerator string, action func()) *mygo.MenuItem {
	return &mygo.MenuItem{Label: label, Accelerator: accelerator, Click: func(_ *mygo.MenuItem, _ *mygo.Window) { action() }}
}

func (a *desktopApp) openBrowser() {
	if a.connection.Backend != "" {
		address := a.connection.Backend
		if a.connection.Frontend != "mygo://localhost/index.html" {
			address = a.connection.Frontend
		}
		go mygo.Shell.OpenExternal(address)
	}
}

func (a *desktopApp) restart() {
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		if _, err := a.backend.call(ctx, protocol.Message{Method: "restart"}); err != nil {
			mygo.RunOnMain(func() { a.report(err) })
		}
	}()
}

func (a *desktopApp) makeMenu() {
	mygo.App.SetMenu(mygo.NewMenu([]*mygo.MenuItem{
		{Label: "NewsNext", Submenu: []*mygo.MenuItem{
			{Role: mygo.RoleAbout}, mygo.Separator(),
			item(locales.SettingsMenu(), "CmdOrCtrl+,", a.showSettings),
			item(locales.InstallCLIMenu(), "", func() { a.showSettings(); a.installCLI() }), mygo.Separator(),
			{Role: mygo.RoleHide}, {Role: mygo.RoleHideOthers}, {Role: mygo.RoleUnhide}, mygo.Separator(),
			item(locales.QuitMenu(), "CmdOrCtrl+Q", func() { a.quit(true) }),
		}},
		{Label: "File", Submenu: []*mygo.MenuItem{item(locales.OpenBrowser(), "", a.openBrowser), mygo.Separator(), {Role: mygo.RoleClose}}},
		{Role: mygo.RoleEditMenu},
		{Label: "View", Submenu: []*mygo.MenuItem{
			item(locales.Reload(), "CmdOrCtrl+R", func() {
				if a.window != nil {
					a.waitForRender()
					a.window.Page().Reload()
				}
			}), mygo.Separator(),
			item(locales.ActualSize(), "CmdOrCtrl+0", func() { a.setZoom(1) }),
			item(locales.ZoomIn(), "CmdOrCtrl++", func() { a.setZoom(a.zoom + .1) }),
			item(locales.ZoomOut(), "CmdOrCtrl+-", func() { a.setZoom(a.zoom - .1) }), mygo.Separator(),
			{Role: mygo.RoleToggleFullScreen}, mygo.Separator(), item(locales.Reconnect(), "", a.restart),
		}},
		{Label: "Window", Role: mygo.RoleWindowMenu, Submenu: []*mygo.MenuItem{
			{Role: mygo.RoleMinimize}, {Role: mygo.RoleZoom}, mygo.Separator(), item(locales.ShowMain(), "CmdOrCtrl+1", a.showWindow), {Role: mygo.RoleFront},
		}},
	}))
}

func (a *desktopApp) makeTray() {
	if a.tray != nil {
		return
	}
	icon, err := os.ReadFile(filepath.Join(a.resources, "tray.png"))
	if err != nil {
		a.report(err)
		return
	}
	a.tray, err = mygo.NewTray(mygo.TrayOptions{ID: "newsnext", Icon: icon, IconIsTemplate: true, ToolTip: "NewsNext", Menu: mygo.NewMenu([]*mygo.MenuItem{
		{Label: locales.Running(), Disabled: true}, mygo.Separator(),
		item(locales.OpenApp(), "", a.showWindow), item(locales.SettingsMenu(), "", a.showSettings), item(locales.OpenBrowser(), "", a.openBrowser),
		mygo.Separator(), item(locales.QuitMenu(), "", func() { a.quit(true) }),
	})})
	if err != nil {
		a.report(err)
	}
}
