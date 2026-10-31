package main

import (
	"encoding/json"
	"os"
	"path/filepath"

	"github.com/egoist/mygo"
	"newsnext/desktop/locales"
)

func (a *desktopApp) makeTray() {
	if a.tray != nil {
		return
	}
	icon, err := os.ReadFile(filepath.Join(a.resources, "tray.png"))
	if err != nil {
		a.report(err)
		return
	}
	data, err := os.ReadFile(filepath.Join(a.resources, "bin", "runtime.json"))
	if err != nil {
		a.report(err)
		return
	}
	var info struct {
		PackageVersion string `json:"packageVersion"`
	}
	if err := json.Unmarshal(data, &info); err != nil {
		a.report(err)
		return
	}
	name, version := mygo.App.Name(), mygo.App.Version()
	header := item(name+" · "+locales.Running(), "", a.showWindow)
	png, err := os.ReadFile(filepath.Join(a.resources, "menu-icon.png"))
	if err == nil {
		header.Icon, err = mygo.NewMenuIcon(png, false)
	}
	if err != nil {
		a.report(err)
	}
	menu := mygo.NewMenu([]*mygo.MenuItem{
		header, mygo.Separator(),
		{Label: "NewsNext " + version, Disabled: true},
		{Label: "Bun " + info.PackageVersion, Disabled: true},
		mygo.Separator(), item(locales.OpenBrowser(), "", a.openBrowser), item(locales.SettingsMenu(), "CmdOrCtrl+,", a.showSettings),
		mygo.Separator(), item(locales.QuitMenu(), "CmdOrCtrl+Q", func() { a.quit(true) }),
	})
	a.tray, err = mygo.NewTray(mygo.TrayOptions{ID: "newsnext", Icon: icon, IconIsTemplate: true, ToolTip: name, Menu: menu})
	if err != nil {
		a.report(err)
	}
}
