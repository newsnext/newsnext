package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"

	"github.com/egoist/mygo"
	"newsnext/desktop/src/locales"
)

func (a *desktopApp) makeTray() {
	if a.tray != nil {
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
	header.Icon, err = mygo.NewMenuIcon(appIcon(a.selectedIconColor()).PNG, false)
	a.appIconMenuItem = header
	if err != nil {
		a.report(err)
	}
	menu := mygo.NewMenu([]*mygo.MenuItem{
		header, mygo.Separator(),
		{Label: "NewsNext " + version, Disabled: true},
		{Label: "Bun " + info.PackageVersion, Disabled: true},
		mygo.Separator(), item(locales.OpenBrowser(), "", a.openBrowser), item(locales.SettingsMenu(), "CmdOrCtrl+,", a.showSettings),
		item(locales.CheckForUpdates(), "", a.checkUpdates),
		mygo.Separator(), item(locales.QuitMenu(), "CmdOrCtrl+Q", func() { a.quit(true) }),
	})
	a.tray, err = mygo.NewTray(mygo.TrayOptions{ID: "newsnext", Icon: icon, IconIsTemplate: runtime.GOOS == "darwin", ToolTip: name, Menu: menu})
	if err != nil {
		a.report(err)
		return
	}
	a.tray.OnClick(a.showWindow)
}
