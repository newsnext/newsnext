package app

import (
	"context"
	"errors"
	"strings"

	"github.com/MoeForge/moego/json"
	"github.com/egoist/mygo"
)

var keepBackgroundRunning = mygo.Power.KeepRunning

type browserConnection struct {
	ID        string `json:"id"`
	Browser   string `json:"browser"`
	Connected bool   `json:"connected"`
}

type browserConnections struct {
	Selected string              `json:"selectedBrowserId"`
	Readonly bool                `json:"readonly"`
	Browsers []browserConnection `json:"browsers"`
}

func (s browserConnections) label(browser browserConnection) string {
	label := browser.Browser
	if label == "" {
		label = "Browser"
	} else {
		label = strings.ToUpper(label[:1]) + label[1:]
	}
	duplicates := 0
	for _, other := range s.Browsers {
		if other.Browser == browser.Browser {
			duplicates++
		}
	}
	if duplicates > 1 {
		label += " · " + browser.ID[:min(8, len(browser.ID))]
	}
	return label
}

// One shell-owned subscription keeps the tray and settings current without a window.
type nativeConnectionsSession struct {
	ctx                        context.Context
	cancel                     context.CancelFunc
	releaseBackground          func()
	rpc                        nativeRPC
	snapshot                   settingsSnapshot
	settingsLoaded             bool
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
	s := a.connections
	if s == nil || s.settingsLoaded && next.Revision < s.snapshot.Revision {
		return true
	}
	if delta {
		if s.settingsLoaded && next.Revision == s.snapshot.Revision {
			return true
		}
		if !s.settingsLoaded || next.Revision != s.snapshot.Revision+1 {
			return false
		}
		next.Data = s.snapshot.Data
	}
	s.snapshot, s.settingsLoaded = next, true
	if err := a.receiveSharedSettings(next); err != nil {
		a.report(err)
	}
	if a.settings != nil && a.settings.ctx != nil && a.settings.ctx.Err() == nil {
		a.settings.rpc, a.settings.error = s.rpc, ""
		a.settings.receive(next)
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
	stopWidgets()
	if a.connections != nil {
		a.connections.cancel()
		if a.connections.releaseBackground != nil {
			a.connections.releaseBackground()
		}
		a.connections = nil
		if a.settings != nil {
			a.settings.rpc = nativeRPC{}
		}
		a.invalidateSettings()
	}
}

func (a *desktopApp) connectionsChanged() {
	a.refreshTrayMenu()
	a.invalidateSettings()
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
				if a.settings != nil {
					a.settings.receiveWeb(previous, next)
				}
			} else {
				s.webLoaded, s.webError = false, err.Error()
			}
			a.connectionsChanged()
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
				if a.settings != nil {
					a.settings.feedsLoaded = false
					a.settings.feedsSequence++
				}
				connectWidgets(a.resources, rpc)
			}
		})
		return errors.Join(refresh(rpc), refreshWeb(rpc), refreshSettings(rpc))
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
			accepted, templateChanged := true, false
			appMain(func() {
				if ctx.Err() != nil || a.connections != s {
					return
				}
				previousTemplate := s.snapshot.Settings.General.FeedIcon.Template
				accepted = a.receiveNativeSettings(snapshot, event.Name == "settings.changed")
				templateChanged = previousTemplate != s.snapshot.Settings.General.FeedIcon.Template
			})
			if !accepted {
				return refreshSettings(rpc)
			}
			if event.Name == "settings.changed" && !templateChanged {
				return nil
			}
			fallthrough
		case "liveCard.changed", "source.catalogChanged":
			var payload struct {
				CardID string `json:"cardId"`
			}
			if event.Name == "liveCard.changed" {
				if err := json.Unmarshal(event.Payload, &payload); err != nil {
					return err
				}
			}
			appMain(func() {
				if ctx.Err() == nil && a.connections == s {
					if event.Name == "source.catalogChanged" && a.settings != nil {
						a.settings.feedsLoaded, a.settings.feedsError = false, ""
						a.settings.feedsSequence++
						a.invalidateSettings()
					}
					refreshWidgets(event.Name, payload.CardID)
				}
			})
			return nil
		case "browser.changed", "browser.selectionChanged":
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
			stopWidgets()
			s.rpc = nativeRPC{}
			if a.settings != nil {
				a.settings.rpc = nativeRPC{}
				if err != nil {
					a.settings.error = err.Error()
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
	if a.quitting || a.backendState != "ready" || s == nil || !s.browserLoaded || s.browserBusy || s.browsers.Readonly || s.browsers.Selected == id {
		return
	}
	connected := false
	for _, browser := range s.browsers.Browsers {
		if browser.ID == id && browser.Connected {
			connected = true
			break
		}
	}
	if !connected {
		return
	}
	s.browserBusy, s.browserError = true, ""
	a.connectionsChanged()
	rpc := s.rpc
	go func() {
		// The event subscription supplies the confirmed result, avoiding a late
		// mutation response overwriting a newer connection/selection event.
		err := rpc.call(s.ctx, "app.selectBrowser", settingsObject{"browserId": id}, nil)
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
