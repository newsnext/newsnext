package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"time"

	"github.com/egoist/mygo"
	"newsnext/desktop/src/internal/protocol"
	"newsnext/desktop/src/locales"
)

var appMain = mygo.RunOnMain
var quitApp = mygo.App.Quit

type desktopApp struct {
	ctx                  context.Context
	root                 string
	instance             *desktopInstance
	backendState         string
	backendError         string
	ready                chan struct{}
	backend              *backend
	connection           protocol.Connection
	window               *mygo.Window
	settingsWindow       *mygo.Window
	settings             *nativeSettings
	radar                DesktopRadarRequest
	pendingRssRoute      string
	rssOpening           bool
	peek                 *peekBrowser
	peekMenuItems        []*mygo.MenuItem
	readerSites          map[string]bool
	preferencesRevision  uint64
	preferencesLoaded    bool
	preferencesBusy      bool
	pendingPreferences   settingsObject
	confirmedPreferences preferences
	tray                 *mygo.Tray
	connections          *nativeConnectionsSession
	requested            bool
	quitting             bool
	state                string
	document             string
	readyTimer           *time.Timer
	renderStartedAt      time.Time
	zoom                 float64
	settingsMessage      string
	settingsInstalling   bool
	settingsInstallPath  string
	settingsRequested    bool
	settingsTab          string
	iconColor            string
	iconRevision         uint64
	appIconMenuItem      *mygo.MenuItem
	updatesAvailable     bool
	updatesAutomatic     bool
	shutdownDone         chan struct{}
	resources            string
	webDirectory         string
	deepLinkScheme       string
	startupDeepLinks     []string
	startup              startupPreferences
	openAtLogin          bool
	navigation           DesktopNavigationRequest
	cancel               context.CancelFunc
	started              chan struct{}
}

func (a *desktopApp) report(err error) {
	if a.quitting {
		return
	}
	fmt.Fprintln(os.Stderr, err)
	if a.requested || a.settingsRequested || a.settingsWindow != nil {
		go mygo.Dialog.Message(mygo.MessageOptions{Type: mygo.MessageError, Title: locales.CouldNotOpen(), Message: err.Error()})
	}
}

func (a *desktopApp) status() *protocol.Status {
	return &protocol.Status{Resources: a.resources, PID: os.Getpid(), DaemonPID: a.connection.PID, WindowVisible: a.window != nil && a.window.IsVisible(), WindowState: a.state, SettingsVisible: a.settingsWindow != nil && a.settingsWindow.IsVisible(), TrayVisible: a.tray != nil, Backend: a.connection.Backend, Frontend: a.connection.Frontend, BackendState: a.backendState, BackendError: a.backendError}
}

func (a *desktopApp) control(b *backend, message protocol.Message) {
	if message.Kind == "request" {
		response := protocol.Message{Kind: "response", ID: message.ID}
		if message.Method != "claim" {
			response.Error = "Unknown native control method"
		} else if message.Connection == nil || message.Connection.Root != a.root || message.Connection.Endpoint == "" || message.Connection.PID != b.cmd.Process.Pid {
			response.Error = "Invalid desktop configuration"
		} else {
			var params json.RawMessage
			appMain(func() {
				if a.pendingRssRoute != "" {
					params, _ = json.Marshal(map[string]string{"route": a.pendingRssRoute})
				} else if a.settingsRequested {
					params, _ = json.Marshal(map[string]string{"route": "/settings/" + a.settingsTab})
				} else if a.navigation.Href != "" {
					params, _ = json.Marshal(map[string]string{"route": a.navigation.Href})
				}
			})
			owned, err := a.instance.attach(a.ctx, message.Connection.Endpoint, b.background, params, a.nativeRequest)
			response.Owned = owned
			if err != nil {
				response.Error = err.Error()
			}
		}
		if b.send(response) != nil {
			return
		}
		if response.Owned && response.Error == "" {
			appMain(func() {
				if a.backend != b || a.quitting || !a.requested || a.pendingRssRoute != "" || a.window != nil {
					return
				}
				// The owned child can initialize while the hidden WebView loads.
				a.connection = *message.Connection
				a.showWindow()
			})
		}
		return
	}
	appMain(func() {
		if a.backend != b || a.quitting {
			return
		}
		switch message.Kind {
		case "connection":
			if message.Connection != nil && backendAlive(b) {
				a.connection = *message.Connection
			}
		case "stopped":
			if message.Explicit {
				a.quit(false)
			}
		}
	})
}

// Shutdown starts once and finishes before mygo relaunches an updated App.
// It must not cancel mygo's quit event: doing so cancels Relaunch too.
func (a *desktopApp) shutdown(explicit bool) {
	if a.quitting {
		return
	}
	a.quitting = true
	a.stopRenderTimer()
	a.stopSettingsSession()
	a.stopConnectionsSession()
	a.cancel()
	if explicit && a.instance != nil && a.instance.owns() {
		if err := pauseDesktop(a.root); err != nil {
			fmt.Fprintln(os.Stderr, err)
		}
	}
	b, started := a.backend, a.started
	a.shutdownDone = make(chan struct{})
	go func() {
		<-started
		if b != nil {
			b.close(explicit)
		}
		if a.instance != nil {
			a.instance.close()
		}
		close(a.shutdownDone)
	}()
}

func (a *desktopApp) quit(explicit bool) {
	if a.quitting {
		return
	}
	a.shutdown(explicit)
	quitApp()
}

func (a *desktopApp) beforeQuit(event *mygo.QuitEvent) {
	// Clear background mode for update relaunch.
	_ = os.Unsetenv("NEWSNEXT_DESKTOP_BACKGROUND")
	// Ending the OS session must not pause future browser/SDK startup.
	a.shutdown(!event.SessionEnding)
}

func (a *desktopApp) waitForShutdown() {
	if a.shutdownDone != nil {
		<-a.shutdownDone
	}
}
