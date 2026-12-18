package app

import (
	"net/url"
	"newsnext/server/protocol"

	"github.com/egoist/mygo"
)

var openWebExternal = mygo.Shell.OpenExternal

func browserURL(value string) bool {
	u, err := url.Parse(value)
	return err == nil && u.User == nil && u.Hostname() != "" && (u.Scheme == "http" || u.Scheme == "https")
}

func (a *desktopApp) syncDock() {
	if a.settingsWindow == nil && a.consoleWindow == nil && a.mainWindow == nil {
		mygo.App.Dock.Hide()
	} else {
		mygo.App.Dock.Show()
	}
}

func (a *desktopApp) openBrowser() {
	local, _ := a.webAccessAddresses()
	a.openWebAddress(local)
}

func (a *desktopApp) openMain() {
	a.queueDeepLinkRoute("")
	a.openRequestedRoute()
}

func (a *desktopApp) openRequestedRoute() {
	a.dispatchRoute(a.showMainWindow, a.presentRadar)
}

func (a *desktopApp) dispatchRoute(show func(string, string, bool), panel func(string, string, string)) {
	if a.quitting {
		return
	}
	if a.settingsRequested {
		a.showSettings()
		return
	}
	if !a.requested {
		return
	}
	if a.backendState == "failed" {
		a.startBackend()
		return
	}
	s := a.connections
	if s == nil || !s.webLoaded || s.webBusy {
		return
	}
	local, _ := a.webAccessAddresses()
	if !s.web.Enabled || local == "" {
		a.selectSettingsTab("webAccess")
		a.showSettings()
		return
	}
	if route, err := parseAppRoute(a.pendingRoute); err == nil && route.Path == "/rss" {
		a.requested, a.pendingRoute = false, ""
		feed, err := rssAddress(route)
		if err != nil {
			a.report(err)
			return
		}
		panel(local, "newsnext-rss", feed)
		return
	}
	target, err := mainWindowURL(local, a.pendingRoute)
	if err != nil {
		a.report(err)
		return
	}
	navigate := a.pendingRoute != ""
	a.requested, a.pendingRoute = false, ""
	show(local, target, navigate)
}

type webAccessSettings struct {
	Proxy        protocol.ProxySettings `json:"proxy"`
	Port         int                    `json:"port"`
	PortManaged  bool                   `json:"portManaged"`
	Enabled      bool                   `json:"enabled"`
	LAN          bool                   `json:"lanAccess"`
	LocalAddress string                 `json:"localAddress"`
	Addresses    []string               `json:"addresses"`
	Readonly     bool                   `json:"readonly"`
	HostManaged  bool                   `json:"hostManaged"`
}

func (a *desktopApp) webAccessAddresses() (local, lan string) {
	s := a.connections
	if a.backendState != "ready" || s == nil || !s.webLoaded {
		return "", ""
	}
	if browserURL(s.web.LocalAddress) {
		local = s.web.LocalAddress
	}
	if s.web.Enabled && s.web.LAN {
		for _, address := range s.web.Addresses {
			if browserURL(address) {
				lan = address
				break
			}
		}
	}
	return local, lan
}

func (a *desktopApp) openWebAddress(address string) {
	s := a.connections
	if a.quitting || s == nil || s.webBusy || !s.web.Enabled || address == "" {
		return
	}
	local, lan := a.webAccessAddresses()
	if address == local || address == lan {
		go openWebExternal(address)
	}
}

func (a *desktopApp) toggleLANAccess() {
	s := a.connections
	if a.quitting || a.backendState != "ready" || s == nil || !s.webLoaded || !s.web.Enabled || s.webBusy || s.web.Readonly || s.web.HostManaged {
		return
	}
	a.updateWebAccess(settingsObject{"lanAccess": !s.web.LAN}, nil)
}

func (a *desktopApp) updateWebAccess(patch settingsObject, done func(webAccessSettings)) {
	s := a.connections
	if a.quitting || a.backendState != "ready" || s == nil || !s.webLoaded || s.webBusy || s.web.Readonly {
		return
	}
	input := settingsObject{"enabled": s.web.Enabled, "lanAccess": s.web.LAN}
	for key, value := range patch {
		input[key] = value
	}
	s.webBusy, s.webError = true, ""
	a.connectionsChanged()
	rpc := s.rpc
	go func() {
		var result webAccessSettings
		err := rpc.call(s.ctx, "app.updateWebAccess", input, &result)
		appMain(func() {
			if s.ctx.Err() != nil || a.connections != s {
				return
			}
			s.webBusy = false
			if err != nil {
				s.webError = err.Error()
			} else if done != nil {
				done(result)
			}
			// The shared event subscription adopts confirmed state for both surfaces.
			a.connectionsChanged()
			// The event can arrive while the settings request is still in flight.
			if a.requested && (err != nil || s.web.Port == result.Port && s.web.Enabled == result.Enabled) {
				a.openRequestedRoute()
			}
		})
	}()
}
