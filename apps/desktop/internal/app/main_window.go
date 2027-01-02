package app

import (
	"errors"
	"net/url"

	"github.com/egoist/mygo"
)

func mainWindowURL(origin, href string) (string, error) {
	base, err := url.Parse(origin)
	if err != nil || base.Scheme != "http" || base.Hostname() != "localhost" || base.Port() == "" || base.User != nil || base.Path != "" || base.RawQuery != "" || base.Fragment != "" {
		return "", errors.New("invalid local NewsNext address")
	}
	if href == "" {
		href = "/"
	}
	route, err := parseAppRoute(href)
	if err != nil {
		return "", err
	}
	return base.ResolveReference(route).String(), nil
}

func (a *desktopApp) syncMainWindow(next webAccessSettings) {
	if a.radarPanel != nil && (!next.Enabled || next.LocalAddress != a.radarOrigin) {
		a.destroyRadarPanel()
	}
	w := a.mainWindow
	if w == nil || next.Enabled && next.LocalAddress == a.mainOrigin {
		return
	}
	if next.Enabled && w.IsVisible() && !a.settingsRequested {
		a.requested = true
	}
	a.destroyMainWindow()
}

func (a *desktopApp) destroyMainWindow() {
	if w := a.mainWindow; w != nil {
		a.mainWindow = nil
		a.mainOrigin = ""
		w.Destroy()
		a.syncDock()
	}
}

func desktopWindowOptions(stateKey, title, lightBackground string) mygo.WindowOptions {
	return mygo.WindowOptions{
		StateKey: stateKey, Title: title, Hidden: true, TitleBarStyle: mygo.TitleBarHiddenInset,
		BackgroundColor: "light-dark(" + lightBackground + ", " + windowDarkBackground + ")",
	}
}

func mainWindowOptions(target string) mygo.WindowOptions {
	opts := desktopWindowOptions("main", "NewsNext", "#ffffff")
	opts.Width, opts.Height = 1300, 840
	opts.MinWidth, opts.MinHeight = 720, 480
	opts.URL = target
	// MyGo disables CSS drag regions in Untrusted mode. Keep the default
	// origin policy and expose no application bindings to the page.
	opts.Page = mygo.PageOptions{SafariTabFocus: true, PreloadScript: "window.__NEWSNEXT_DESKTOP_HOST__ = true;"}
	return opts
}

func (a *desktopApp) showMainWindow(origin, target string, navigate bool) {
	if a.mainWindow != nil && a.mainOrigin != origin {
		a.destroyMainWindow()
	}
	mygo.App.Dock.Show()
	if w := a.mainWindow; w != nil {
		if navigate {
			if err := w.Page().LoadURL(target); err != nil {
				a.report(err)
			}
		}
		showNativeWindow(w)
		return
	}
	w := mygo.NewWindow(mainWindowOptions(target))
	a.mainWindow, a.mainOrigin = w, origin
	w.OnReadyToShow(func() {
		if a.mainWindow == w && !a.quitting {
			showNativeWindow(w)
		}
	})
	w.Page().OnContextMenu(func(e *mygo.ContextMenuEvent) {
		if !e.Editable {
			e.PreventDefault()
		}
	})
	w.OnClose(func(e *mygo.CloseEvent) {
		if !a.quitting {
			e.PreventDefault()
			w.Hide()
		}
	})
	w.OnClosed(func() {
		if a.mainWindow == w {
			a.mainWindow = nil
			a.mainOrigin = ""
			a.syncDock()
		}
	})
	external := func(href string) {
		if browserURL(href) {
			go openWebExternal(href)
			return
		}
		if route, err := deepLinkRoute(href, a.deepLinkScheme); err == nil {
			a.queueDeepLinkRoute(route)
			a.openRequestedRoute()
		}
	}
	w.Page().OnWillNavigate(func(e *mygo.NavigateEvent) {
		u, err := url.Parse(e.URL)
		if err == nil && u.User == nil && u.Scheme+"://"+u.Host == origin {
			return
		}
		e.PreventDefault()
		if e.UserInitiated {
			external(e.URL)
		}
	})
	w.Page().SetWindowOpenHandler(func(req mygo.WindowOpenRequest) *mygo.WindowOptions {
		if req.UserInitiated {
			external(req.URL)
		}
		return nil
	})
}
