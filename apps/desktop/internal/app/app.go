package app

import (
	"context"
	"fmt"
	"os"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
	"newsnext/desktop/internal/app/locales"
	"newsnext/desktop/internal/control"
)

var appMain = mygo.RunOnMain
var quitApp = mygo.App.Quit

type desktopApp struct {
	ctx               context.Context
	root              string
	instance          *desktopInstance
	backendState      string
	backendError      string
	ready             chan struct{}
	backend           *backend
	connection        control.Connection
	mainWindow        *mygo.Window
	mainOrigin        string
	radarPanel        *mygo.Window
	radarOrigin       string
	radarIdle         radarIdleTimer
	radarCancel       context.CancelFunc
	consoleWindow     *mygo.Window
	consoleHistory    consoleHistory
	settingsWindow    *mygo.Window
	settings          *nativeSettings
	tray              *mygo.Tray
	connections       *nativeConnectionsSession
	settingsSnapshot  *ui.Store[settingsSnapshot]
	settingsLoaded    *ui.Signal[bool]
	requested         bool
	quitting          bool
	cliInstallation   *ui.Signal[cliInstallation]
	updateChecks      *ui.Signal[updateChecks]
	settingsRequested bool
	settingsTab       string
	iconColor         string
	appIconMenuItem   *mygo.MenuItem
	shutdownDone      chan struct{}
	resources         string
	deepLinkScheme    string
	startupDeepLinks  []string
	startup           startupPreferences
	openAtLogin       bool
	pendingRoute      string
	cancel            context.CancelFunc
	started           chan struct{}

	notificationPreferences map[string]bool
}

func newDesktopApp() *desktopApp {
	return &desktopApp{
		settingsTab:      "general",
		cliInstallation:  ui.NewSignal(cliInstallation{}),
		updateChecks:     ui.NewSignal(updateChecks{}),
		settingsSnapshot: ui.NewStore(settingsSnapshot{}),
		settingsLoaded:   ui.NewSignal(false),
	}
}

func (a *desktopApp) report(err error) {
	if a.quitting {
		return
	}
	fmt.Fprintln(os.Stderr, err)
	if a.requested || a.settingsRequested || a.settingsWindow != nil || a.mainWindow != nil && a.mainWindow.IsVisible() {
		go mygo.Dialog.Message(mygo.MessageOptions{Type: mygo.MessageError, Title: locales.CouldNotOpen(), Message: err.Error()})
	}
}

func (a *desktopApp) status() *control.Status {
	return &control.Status{Resources: a.resources, PID: os.Getpid(), DaemonPID: a.connection.PID, SettingsVisible: a.settingsWindow != nil && a.settingsWindow.IsVisible(), TrayVisible: a.tray != nil, Backend: a.connection.Backend, BackendState: a.backendState, BackendError: a.backendError}
}

// Shutdown starts once and finishes before mygo relaunches an updated App.
// It must not cancel mygo's quit event: doing so cancels Relaunch too.
func (a *desktopApp) shutdown() {
	if a.quitting {
		return
	}
	a.quitting = true
	a.cancelRadar()
	a.stopSettingsSession()
	a.stopConnectionsSession()
	a.cancel()
	b, started := a.backend, a.started
	a.shutdownDone = make(chan struct{})
	go func() {
		<-started
		if b != nil {
			b.close()
		}
		if a.instance != nil {
			a.instance.close()
		}
		close(a.shutdownDone)
	}()
}

func (a *desktopApp) quit() {
	if a.quitting {
		return
	}
	a.shutdown()
	quitApp()
}

func (a *desktopApp) beforeQuit(_ *mygo.QuitEvent) {
	// Clear background mode for update relaunch.
	_ = os.Unsetenv("NEWSNEXT_DESKTOP_BACKGROUND")
	a.shutdown()
}

func (a *desktopApp) waitForShutdown() {
	if a.shutdownDone != nil {
		<-a.shutdownDone
	}
}
