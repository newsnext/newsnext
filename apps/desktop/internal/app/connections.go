package app

import (
	"context"
	"errors"
	"unicode"
	"unicode/utf8"

	"github.com/MoeForge/moego/json"
	"github.com/egoist/mygo"
	"newsnext/server/runtime/browser"
)

var keepBackgroundRunning = mygo.Power.KeepRunning

type browserConnection struct {
	ID               string `json:"id"`
	Browser          string `json:"browser"`
	Name             string `json:"name"`
	ExtensionVersion string `json:"extensionVersion"`
	Connected        bool   `json:"connected"`
}

type browserConnections struct {
	Selected string              `json:"defaultBrowserConnectionId"`
	Readonly bool                `json:"readonly"`
	Browsers []browserConnection `json:"browsers"`
}

func (b browserConnections) connected(id string) bool {
	for _, item := range b.Browsers {
		if item.ID == id && item.Connected {
			return true
		}
	}
	return false
}

func browserDisplayName(label string) string {
	if label == "" {
		label = "Browser"
	} else if b := browser.Identify(label); b.ID != "" && b.ID != "chrome" && b.ID != "edge" {
		label = b.Name
	} else {
		first, size := utf8.DecodeRuneInString(label)
		label = string(unicode.ToUpper(first)) + label[size:]
	}
	return label
}

func (s browserConnections) label(profile browserConnection) string {
	label := browserDisplayName(profile.Browser)
	if profile.Name != "" {
		return label + " · " + profile.Name
	}
	for _, other := range s.Browsers {
		if other.Browser == profile.Browser && other.ID != profile.ID {
			return label + " · " + profile.ID[:min(8, len(profile.ID))]
		}
	}
	return label
}

// One shell-owned subscription keeps the tray and settings current without a window.
type nativeConnectionsSession struct {
	ctx                        context.Context
	cancel                     context.CancelFunc
	releaseBackground          func()
	rpc                        nativeRPC
	hasSnapshot                bool
	browsers                   browserConnections
	browserLoaded, browserBusy bool
	browserError               string
	web                        webAccessSettings
	webLoaded                  bool
	webBusy                    bool
	webError                   string
}

// One revisioned snapshot feeds the shell and every native window. A settings
// delta cannot advance past a Board change that has not arrived yet.
func (a *desktopApp) receiveNativeSettings(next settingsSnapshot, delta bool) bool {
	session := a.connections
	if session == nil {
		return true
	}
	previous := a.settingsSnapshot.Peek()
	loaded := a.settingsLoaded.Peek()
	if loaded && next.Revision < previous.Revision {
		return true
	}
	if delta {
		if !session.hasSnapshot {
			return false
		}
		if next.Revision == previous.Revision {
			return true
		}
		if next.Revision != previous.Revision+1 {
			return false
		}
		next.Data = previous.Data
	}
	if settings := a.settings; settings != nil && (!loaded || settings.template.Peek() == previous.Settings.General.FeedIcon.Template) {
		settings.template.Set(next.Settings.General.FeedIcon.Template)
	}
	session.hasSnapshot = true
	a.settingsSnapshot.Set(next)
	a.settingsLoaded.Set(true)
	if err := a.syncIconColor(next.Settings.Appearance.AppIconColor); err != nil {
		a.report(err)
	}
	appearance, before := next.Settings.Appearance, previous.Settings.Appearance
	if !loaded || appearance.LocalePreference != before.LocalePreference || appearance.ThemeMode != before.ThemeMode {
		applySettingsAppearance(next)
	}
	if settings := a.settings; settings != nil && settings.ctx != nil && settings.ctx.Err() == nil {
		settings.rpc.Set(session.rpc)
		settings.error.Set("")
	}
	return true
}

func (a *desktopApp) startConnectionsSession() {
	a.stopConnectionsSession()
	ctx, cancel := context.WithCancel(a.ctx)
	s := &nativeConnectionsSession{
		ctx: ctx, cancel: cancel, rpc: nativeRPC{a.connection.Backend, a.connection.Token},
		releaseBackground: keepBackgroundRunning("NewsNext background synchronization"),
	}
	a.connections = s
	go a.connectionEvents(s, a.backend)
}

func (a *desktopApp) stopConnectionsSession() {
	if a.connections != nil {
		a.connections.cancel()
		if a.connections.releaseBackground != nil {
			a.connections.releaseBackground()
		}
		a.connections = nil
		if a.settings != nil {
			a.settings.rpc.Set(nativeRPC{})
		}
		a.syncSettingsConnections()
	}
}

func (a *desktopApp) connectionsChanged() {
	a.refreshTrayMenu()
	a.syncSettingsConnections()
}

func (a *desktopApp) connectionEvents(s *nativeConnectionsSession, b *backend) {
	ctx := s.ctx
	refresh := func(rpc nativeRPC) error {
		var next browserConnections
		err := rpc.call(ctx, "app.connection", settingsObject{}, &next)
		appMain(func() {
			if ctx.Err() != nil || a.connections != s {
				return
			}
			if err == nil {
				s.browsers, s.browserLoaded, s.browserError = next, true, ""
			} else {
				s.browserLoaded, s.browserError = false, err.Error()
			}
			a.connectionsChanged()
		})
		return err
	}
	refreshWeb := func(rpc nativeRPC) error {
		var next webAccessSettings
		err := rpc.call(ctx, "app.webAccess", settingsObject{}, &next)
		appMain(func() {
			if ctx.Err() != nil || a.connections != s {
				return
			}
			if err == nil {
				previous := s.web
				s.web, s.webLoaded, s.webError = next, true, ""
				a.syncMainWindow(next)
				if a.settings != nil {
					a.settings.receiveWeb(previous, next)
				}
			} else {
				s.webLoaded, s.webError = false, err.Error()
			}
			a.connectionsChanged()
			if err == nil && a.requested {
				a.openRequestedRoute()
			} else if err != nil && a.requested {
				a.report(err)
			}
		})
		return err
	}
	refreshSettings := func(rpc nativeRPC) error {
		var snapshot settingsSnapshot
		if err := rpc.call(ctx, "app.state", settingsObject{}, &snapshot); err != nil {
			return err
		}
		appMain(func() {
			if ctx.Err() == nil && a.connections == s {
				a.receiveNativeSettings(snapshot, false)
			}
		})
		return nil
	}
	s.rpc.watch(ctx, b, func(rpc nativeRPC) error {
		appMain(func() {
			if ctx.Err() == nil && a.connections == s {
				s.rpc = rpc
				a.connection.Backend = rpc.backend
			}
		})
		return errors.Join(refreshSettings(rpc), refresh(rpc), refreshWeb(rpc))
	}, func(rpc nativeRPC, event nativeEvent) error {
		for _, definition := range notificationCatalog {
			if event.Name == definition.event {
				go a.notifyEvent(s, definition, event.Payload)
			}
		}
		switch event.Name {
		case "state", "settings.changed":
			var snapshot settingsSnapshot
			if err := json.Unmarshal(event.Payload, &snapshot); err != nil {
				return err
			}
			accepted := true
			appMain(func() {
				if ctx.Err() != nil || a.connections != s {
					return
				}
				accepted = a.receiveNativeSettings(snapshot, event.Name == "settings.changed")
			})
			if !accepted {
				return refreshSettings(rpc)
			}
		case "radar.open":
			var launch radarLaunch
			if err := json.Unmarshal(event.Payload, &launch); err != nil {
				return err
			}
			appMain(func() {
				if ctx.Err() == nil && a.connections == s {
					a.openRadar(launch)
				}
			})
		case "browser.changed":
			return refresh(rpc)
		case "daemon.statusChanged":
			return refreshWeb(rpc)
		}
		return nil
	}, func(err error) {
		appMain(func() {
			if ctx.Err() != nil || a.connections != s {
				return
			}
			s.rpc = nativeRPC{}
			if a.settings != nil {
				a.settings.rpc.Set(nativeRPC{})
				if err != nil {
					a.settings.error.Set(err.Error())
				}
			}
			s.browserLoaded, s.webLoaded = false, false
			if err != nil {
				s.browserError, s.webError = err.Error(), err.Error()
			}
			a.connectionsChanged()
		})
	})
}

func (a *desktopApp) selectBrowser(id string) {
	s := a.connections
	if s == nil || s.browsers.Selected == id || !s.browsers.connected(id) {
		return
	}
	a.changeBrowserConnection("app.selectBrowser", settingsObject{"browserConnectionId": id})
}

func (a *desktopApp) changeBrowserConnection(method string, params settingsObject) {
	s := a.connections
	if a.quitting || a.backendState != "ready" || s == nil || !s.browserLoaded || s.browserBusy || s.browsers.Readonly {
		return
	}
	s.browserBusy, s.browserError = true, ""
	a.connectionsChanged()
	rpc := s.rpc
	go func() {
		// The event subscription supplies the confirmed result, avoiding a late
		// mutation response overwriting a newer connection/selection event.
		err := rpc.call(s.ctx, method, params, nil)
		appMain(func() {
			if s.ctx.Err() != nil || a.connections != s {
				return
			}
			s.browserBusy = false
			if err != nil {
				s.browserError = err.Error()
			}
			a.connectionsChanged()
		})
	}()
}
