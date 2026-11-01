package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"time"

	"github.com/egoist/mygo"
	"newsnext/desktop/src/internal/protocol"
	"newsnext/desktop/src/locales"
)

type desktopApp struct {
	backend             *backend
	connection          protocol.Connection
	window              *mygo.Window
	tray                *mygo.Tray
	requested           bool
	quitting            bool
	state               string
	document            string
	readyTimer          *time.Timer
	zoom                float64
	settingsMessage     string
	settingsInstalling  bool
	settingsInstallPath string
	settingsRequested   bool
	settingsVisible     bool
	settingsTab         string
	settingsRevision    uint64
	iconColor           string
	appIconMenuItem     *mygo.MenuItem
	updatesAvailable    bool
	updatesAutomatic    bool
	shutdownDone        chan struct{}
	resources           string
	cancel              context.CancelFunc
	started             chan struct{}
}

func (a *desktopApp) report(err error) {
	if a.quitting {
		return
	}
	fmt.Fprintln(os.Stderr, err)
	if a.requested {
		go mygo.Dialog.Message(mygo.MessageOptions{Type: mygo.MessageError, Title: locales.CouldNotOpen(), Message: err.Error()})
	}
}

func (a *desktopApp) status() *protocol.Status {
	return &protocol.Status{Resources: a.resources, PID: os.Getpid(), DaemonPID: a.connection.PID, WindowVisible: a.window != nil && a.window.IsVisible(), WindowState: a.state, SettingsVisible: a.settingsVisible && a.window != nil && a.window.IsVisible(), TrayVisible: a.tray != nil, Backend: a.connection.Backend, Frontend: a.connection.Frontend}
}

func (a *desktopApp) control(message protocol.Message) {
	switch message.Kind {
	case "request":
		response := protocol.Message{Kind: "response", ID: message.ID}
		mygo.RunOnMain(func() {
			switch message.Method {
			case "open":
				a.showWindow()
			case "status":
			default:
				response.Error = "Unknown native control method"
			}
			response.Status = a.status()
		})
		_ = a.backend.send(response)
	case "connection":
		if message.Connection != nil {
			mygo.RunOnMain(func() {
				a.connection = *message.Connection
				if a.window != nil && !a.quitting && message.Method == "restart" {
					if a.settingsVisible {
						a.settingsRequested = true
						a.settingsVisible = false
					}
					a.waitForRender()
					a.window.Page().Reload()
				}
			})
		}
	case "stopped":
		mygo.RunOnMain(func() { a.quit(false) })
	}
}

// Shutdown starts once and finishes before mygo relaunches an updated App.
// It must not cancel mygo's quit event: doing so cancels Relaunch too.
func (a *desktopApp) shutdown(explicit bool) {
	if a.quitting {
		return
	}
	a.quitting = true
	if a.readyTimer != nil {
		a.readyTimer.Stop()
	}
	a.cancel()
	a.shutdownDone = make(chan struct{})
	go func() {
		<-a.started
		a.backend.close(explicit)
		close(a.shutdownDone)
	}()
}

func (a *desktopApp) quit(explicit bool) {
	if a.quitting {
		return
	}
	a.shutdown(explicit)
	mygo.App.Quit()
}

func (a *desktopApp) beforeQuit(*mygo.QuitEvent) {
	// Relaunch opens the new App in the foreground even when a browser
	// originally started this instance in the background.
	_ = os.Unsetenv("NEWSNEXT_DESKTOP_BACKGROUND")
	a.shutdown(true)
}

func (a *desktopApp) waitForShutdown() {
	if a.shutdownDone != nil {
		<-a.shutdownDone
	}
}

func (a *desktopApp) start(ctx context.Context) {
	connection, err := a.backend.start(ctx, a.resources)
	close(a.started)
	mygo.RunOnMain(func() {
		if a.quitting {
			return
		}
		if err != nil {
			if !errors.Is(err, errForwarded) {
				a.report(err)
			}
			a.quit(false)
			return
		}
		a.connection = connection

		a.loadPreferences()
		if err := applyAppIcon(a, appIcon(a.selectedIconColor()).PNG); err != nil {
			a.report(err)
		}
		a.makeTray()
		if a.requested {
			a.showWindow()
		}
	})
	go func() { <-a.backend.done; mygo.RunOnMain(func() { a.quit(false) }) }()
}
