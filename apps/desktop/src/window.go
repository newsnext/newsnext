package main

import (
	"errors"
	"fmt"
	"net/url"
	"runtime"
	"time"

	"github.com/egoist/mygo"
)

// Native navigation and window.open share the Web UI's current link preference.
var DesktopLinkRequested = mygo.NewEvent[string]("desktopLinkRequested")

func (a *desktopApp) openLink(value string) {
	if !browserURL(value) {
		go (&Desktop{a}).OpenExternal(value)
		return
	}
	if a.window == nil {
		return
	}
	if err := DesktopLinkRequested.Emit(a.window, value); err != nil {
		a.report(err)
	}
}

func (a *desktopApp) stopRenderTimer() {
	if a.readyTimer != nil {
		a.readyTimer.Stop()
		a.readyTimer = nil
	}
}

func (a *desktopApp) waitForRender() {
	a.stopRenderTimer()
	if a.state != "loading" || a.renderStartedAt.IsZero() {
		a.renderStartedAt = time.Now()
	}
	a.state = "loading"
	var timer *time.Timer
	timer = time.AfterFunc(30*time.Second, func() {
		mygo.RunOnMain(func() {
			if a.readyTimer == timer && a.state == "loading" && !a.quitting {
				a.readyTimer = nil
				a.state = "failed"
				a.report(errors.New("The NewsNext page did not finish rendering. Open NewsNext again to retry."))
			}
		})
	})
	a.readyTimer = timer
}

func (a *desktopApp) showWindow() {
	if a.quitting {
		return
	}
	a.requested = true
	if a.backendState == "failed" {
		a.startBackend()
		return
	}
	if a.connection.Frontend == "" {
		return
	}
	mygo.App.Dock.Show()
	if a.window == nil {
		titlebar := mygo.TitleBarDefault
		if runtime.GOOS == "darwin" || runtime.GOOS == "windows" {
			titlebar = mygo.TitleBarHiddenInset
		}
		pageOptions := a.applicationPageOptions()
		win := mygo.NewWindow(mygo.WindowOptions{Title: "NewsNext", Width: 1300, Height: 840, MinWidth: 720, MinHeight: 480, Hidden: true, TitleBarStyle: titlebar, StateKey: "main", Page: pageOptions})
		a.window = win
		win.OnFocus(a.syncPeekMenu)
		win.Page().OnContextMenu(func(event *mygo.ContextMenuEvent) {
			if !event.Editable {
				event.PreventDefault()
			}
		})
		configureWebView(a.resources)
		a.waitForRender()
		win.OnClosed(func() {
			a.stopRenderTimer()
			a.window = nil
			a.state = "closed"
			a.document = ""
			a.radar.Connection = nil
			a.requested = false
			a.syncDock()
		})
		win.Page().OnWillNavigate(func(e *mygo.NavigateEvent) {
			if !allowedNavigation(e.URL) {
				e.PreventDefault()
				a.openLink(e.URL)
			}
		})
		win.Page().SetWindowOpenHandler(func(request mygo.WindowOpenRequest) *mygo.WindowOptions {
			a.openLink(request.URL)
			return nil
		})
		win.Page().OnDidFailLoad(func(err *mygo.LoadError) { a.state = "failed"; a.report(err) })
		win.Page().OnRenderProcessGone(func(reason string) { a.state = "failed"; a.report(fmt.Errorf("WebView stopped: %s", reason)) })
		if err := win.Page().LoadURL(a.connection.Frontend); err != nil {
			a.report(err)
		}
	} else if a.state == "failed" {
		a.waitForRender()
		a.window.Page().Reload()
	}
	a.reveal()
}

func allowedNavigation(value string) bool {
	u, err := url.Parse(value)
	if err == nil && runtime.GOOS == "windows" && u.Scheme == "http" && u.Host == "mygo.localhost" {
		u.Scheme = "mygo"
		u.Host = "localhost"
	}
	if err != nil || u.User != nil {
		return false
	}
	return u.Scheme == "mygo" && u.Host == "localhost" && (u.Path == "" || u.Path == "/")
}

func (a *desktopApp) reveal() {
	if a.window == nil || a.state != "ready" || !a.requested || a.quitting {
		return
	}
	if a.window.IsMinimized() {
		a.window.Restore()
	}
	a.window.Show()
	a.window.Focus()
	mygo.App.Focus()
}

func (a *desktopApp) syncDock() {
	if a.window == nil && a.settingsWindow == nil {
		mygo.App.Dock.Hide()
	} else {
		mygo.App.Dock.Show()
	}
}

func (a *desktopApp) applicationPageOptions() mygo.PageOptions {
	return mygo.PageOptions{
		ZoomFactor: a.zoom,
		// Follow macOS keyboard navigation instead of forcing every control into Tab order.
		SafariTabFocus: true,
		PreloadScript:  "window.__NEWSNEXT_DESKTOP_HOST__ = true;",
	}
}
func (a *desktopApp) isApplicationPage(page *mygo.Page) bool {
	return page != nil && a.window != nil && page == a.window.Page()
}
