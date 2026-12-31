package app

import (
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"

	"github.com/egoist/mygo"
	"newsnext/desktop/internal/app/locales"
)

func (a *desktopApp) serverStatus() string {
	status := locales.BackendStopped()
	switch a.backendState {
	case "ready":
		status = locales.Running()
	case "starting":
		status = locales.Starting()
	case "restarting":
		status = locales.Restarting()
	}
	return locales.ServerStatus(status)
}

func (a *desktopApp) serverMenuItem() *mygo.MenuItem {
	restart := item(locales.RestartServer(), "", a.restartBackend)
	restart.ID = "restart-server"
	restart.KeepOpen = true
	restart.Disabled = a.backendBusy()
	return &mygo.MenuItem{ID: "server", Label: a.serverStatus(), Submenu: []*mygo.MenuItem{restart}}
}

func (b browserConnections) statusLabel(browser browserConnection) string {
	status := locales.BrowserDisconnected()
	if browser.Connected {
		status = locales.BrowserConnected()
	}
	return b.label(browser) + " · " + status
}

func (a *desktopApp) browserStatus() string {
	if a.backendState != "ready" {
		return locales.BrowserExtensionStatus(locales.BrowserServerUnavailable())
	}
	s := a.connections
	if s == nil || !s.browserLoaded {
		status := locales.BrowserChecking()
		if s != nil && s.browserError != "" {
			status = locales.BrowserStatusUnavailable()
		}
		return locales.BrowserExtensionStatus(status)
	}
	for _, browser := range s.browsers.Browsers {
		if browser.ID == s.browsers.Selected {
			return locales.BrowserExtensionStatus(s.browsers.statusLabel(browser))
		}
	}
	return locales.BrowserExtensionStatus(locales.BrowserDisconnected())
}

func (a *desktopApp) browserMenuItem() *mygo.MenuItem {
	menu := &mygo.MenuItem{ID: "browser", Label: a.browserStatus()}
	s := a.connections
	if a.backendState == "ready" && s != nil && s.browserLoaded {
		for _, browser := range s.browsers.Browsers {
			entry := item(s.browsers.statusLabel(browser), "", func() { a.selectBrowser(browser.ID) })
			entry.Type, entry.Checked = mygo.MenuItemRadio, browser.ID == s.browsers.Selected
			entry.Disabled = !browser.Connected || s.browsers.Readonly || s.browserBusy || entry.Checked
			menu.Submenu = append(menu.Submenu, entry)
		}
		if len(s.browsers.Browsers) == 0 {
			menu.Submenu = append(menu.Submenu, &mygo.MenuItem{Label: locales.NoConnectedBrowsers(), Disabled: true})
		}
		if s.browserBusy {
			menu.Submenu = append(menu.Submenu, &mygo.MenuItem{Label: locales.BrowserSwitching(), Disabled: true})
		}
	}
	if s != nil && s.browserError != "" {
		menu.Submenu = append(menu.Submenu, &mygo.MenuItem{Label: locales.BrowserConnectionError(s.browserError), Disabled: true})
	}
	if len(menu.Submenu) > 0 {
		menu.Submenu = append(menu.Submenu, mygo.Separator())
	}
	menu.Submenu = append(menu.Submenu, item(locales.BrowserSettings(), "", func() {
		a.selectSettingsTab("browser")
		a.showSettings()
	}))
	return menu
}

func (a *desktopApp) webAccessLabel() string {
	if s := a.connections; a.backendState == "ready" && s != nil && s.webLoaded && s.web.Port > 0 {
		return locales.WebAccessPort(strconv.Itoa(s.web.Port))
	}
	return locales.WebAccess()
}

func (a *desktopApp) webAccessMenuItem() *mygo.MenuItem {
	s := a.connections
	available := a.backendState == "ready" && s != nil && s.webLoaded
	allow := item(locales.AllowWebAccess(), "", func() {
		if current := a.connections; current != nil && current.webLoaded {
			a.updateWebAccess(settingsObject{"enabled": !current.web.Enabled}, nil)
		}
	})
	allow.Type = mygo.MenuItemCheckbox
	allow.Disabled = !available
	allowLAN := item(locales.LanAccess(), "", a.toggleLANAccess)
	allowLAN.Type = mygo.MenuItemCheckbox
	allowLAN.Disabled = !available
	if available {
		allow.Checked = s.web.Enabled
		allow.Disabled = s.web.Readonly || s.webBusy
		allowLAN.Checked = s.web.LAN
		allowLAN.Disabled = !s.web.Enabled || s.web.Readonly || s.web.HostManaged || s.webBusy
		if s.webBusy {
			allow.Label = locales.WebAccessUpdating()
		}
	}
	if !available {
		allow.ToolTip = locales.WebAccessLoading()
		if a.backendState != "ready" || s != nil && s.webError != "" {
			allow.ToolTip = locales.WebAccessUnavailable()
		}
	}
	local, lan := a.webAccessAddresses()
	localLabel := strings.TrimPrefix(strings.TrimPrefix(local, "http://"), "https://")
	lanLabel := strings.TrimPrefix(strings.TrimPrefix(lan, "http://"), "https://")
	if localLabel == "" {
		localLabel = locales.WebLocalAddress()
	}
	if lanLabel == "" {
		lanLabel = locales.WebLANAddress()
	}
	localLink := item(localLabel, "", func() { a.openWebAddress(local) })
	lanLink := item(lanLabel, "", func() { a.openWebAddress(lan) })
	localLink.ToolTip, lanLink.ToolTip = locales.OpenBrowser(), locales.OpenBrowser()
	localLink.Disabled = !available || !s.web.Enabled || s.webBusy || local == ""
	lanLink.Disabled = !available || !s.web.Enabled || !s.web.LAN || s.webBusy || lan == ""
	menu := &mygo.MenuItem{ID: "web-access", Label: a.webAccessLabel(), Submenu: []*mygo.MenuItem{allow, localLink, allowLAN, lanLink}}
	if s != nil && s.webError != "" {
		menu.Submenu = append(menu.Submenu, &mygo.MenuItem{Label: locales.WebAccessError(s.webError), Disabled: true})
	}
	menu.Submenu = append(menu.Submenu, mygo.Separator(), item(locales.SettingsMenu(), "", func() {
		a.selectSettingsTab("webAccess")
		a.showSettings()
	}))
	return menu
}

func (a *desktopApp) makeTray() {
	if a.tray != nil || a.instance != nil && !a.instance.owns() {
		return
	}
	icon := appIcon(a.selectedIconColor()).PNG
	if runtime.GOOS == "darwin" {
		var err error
		icon, err = os.ReadFile(filepath.Join(a.resources, "tray.png"))
		if err != nil {
			a.report(err)
			return
		}
	}
	a.trayMenu = a.buildTrayMenu()
	var err error
	a.tray, err = mygo.NewTray(mygo.TrayOptions{
		ID: "newsnext", Icon: icon, IconIsTemplate: runtime.GOOS == "darwin",
		Menu: a.trayMenu, ToolTip: a.trayToolTip(),
	})
	if err != nil {
		a.report(err)
		return
	}
	a.tray.OnClick(a.openMain)
	// SetMenu builds the next menu. Only item setters update an open menu.
	a.tray.OnMenuWillOpen(func() {
		a.trayMenu = a.buildTrayMenu()
		a.tray.SetMenu(a.trayMenu)
	})
}

func (a *desktopApp) buildTrayMenu() *mygo.Menu {
	header := item(locales.OpenApp(), "", a.openMain)
	header.ID = "open-app"
	icon, err := mygo.NewMenuIcon(appIcon(a.selectedIconColor()).PNG, false)
	header.Icon = icon
	if err != nil {
		a.report(err)
	}
	return mygo.NewMenu([]*mygo.MenuItem{
		header,
		mygo.Separator(),
		a.serverMenuItem(),
		a.browserMenuItem(),
		a.webAccessMenuItem(),
		mygo.Separator(),
		item(locales.ConsoleTitle(), "CmdOrCtrl+2", a.showConsole),
		item(locales.SettingsMenu(), "CmdOrCtrl+,", a.showSettings),
		item(locales.AboutMenu(), "", a.showAbout),
		mygo.Separator(),
		item(locales.QuitMenu(), "CmdOrCtrl+Q", a.quit),
	})
}

func (a *desktopApp) trayToolTip() string {
	tooltip := mygo.App.Name() + "\n" + a.trayMenu.ItemByID("server").Label + "\n" + a.trayMenu.ItemByID("browser").Label
	if a.backendError != "" {
		tooltip += "\n" + a.backendError
	}
	return tooltip
}

func (a *desktopApp) updateTrayStatus() {
	setLabel := func(id, label string) {
		if entry := a.trayMenu.ItemByID(id); entry.Label != label {
			entry.SetLabel(label)
		}
	}
	setLabel("server", a.serverStatus())
	setLabel("browser", a.browserStatus())
	setLabel("web-access", a.webAccessLabel())
	restart := a.trayMenu.ItemByID("restart-server")
	if busy := a.backendBusy(); restart.Disabled != busy {
		restart.SetEnabled(!busy)
	}
}

func (a *desktopApp) refreshTrayMenu() {
	if a.tray == nil {
		return
	}
	a.updateTrayStatus()
	a.tray.SetToolTip(a.trayToolTip())
}

func (a *desktopApp) refreshTray() {
	if !mygo.App.IsReady() {
		return
	}
	a.makeMenu()
	if a.tray == nil {
		a.makeTray()
	} else {
		a.refreshTrayMenu()
	}
}
