package main

import "github.com/egoist/mygo"

var openWebExternal = mygo.Shell.OpenExternal

type webAccessSettings struct {
	Port            int      `json:"port"`
	PortManaged     bool     `json:"portManaged"`
	Enabled         bool     `json:"enabled"`
	LAN             bool     `json:"lanAccess"`
	RequirePassword bool     `json:"requirePassword"`
	HasPassword     bool     `json:"hasPassword"`
	LocalAddress    string   `json:"localAddress"`
	Addresses       []string `json:"addresses"`
	Readonly        bool     `json:"readonly"`
	HostManaged     bool     `json:"hostManaged"`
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
	input := settingsObject{"enabled": s.web.Enabled, "lanAccess": s.web.LAN, "requirePassword": s.web.RequirePassword}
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
		})
	}()
}
