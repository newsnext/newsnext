package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/url"
	"runtime"
	"time"

	"github.com/egoist/mygo"
)

const (
	radarWidth        = 424
	radarHeight       = 576
	radarCornerRadius = 36
)

type radarWindow struct {
	window   *mygo.Window
	token    string
	revision string
	document string
	area     mygo.Rectangle
	timer    *time.Timer
	started  time.Time
}

// Radar exposes only the owned tool window's scoped session and native actions.
type Radar struct{ app *desktopApp }

func radarBounds(area mygo.Rectangle, width, height int) mygo.Rectangle {
	width = min(width, max(1, area.Width-32))
	height = min(height, max(1, area.Height-32))
	return mygo.Rectangle{X: area.X + (area.Width-width)/2, Y: area.Y + (area.Height-height)/2, Width: width, Height: height}
}

func (a *desktopApp) closeRadar() {
	if a.radar != nil {
		a.radar.window.Close()
	}
}

func (a *desktopApp) openRadar(connection Connection) error {
	if a.backendState != "ready" || connection.Backend != a.connection.Backend || connection.Token == "" || connection.Token == a.connection.Token {
		return errors.New("Radar connection is unavailable")
	}
	area := mygo.Screen.DisplayNearestPoint(mygo.Screen.CursorScreenPoint()).WorkArea
	// A new Windows tool window belongs to the currently active virtual desktop.
	if runtime.GOOS == "windows" {
		a.closeRadar()
	}
	if a.radar == nil {
		trusted := []string{}
		if u, err := url.Parse(a.connection.Frontend); err == nil && u.Scheme == "http" {
			trusted = append(trusted, u.Scheme+"://"+u.Host)
		}
		// The first Radar page must finish loading while its window is hidden.
		win := mygo.NewWindow(mygo.WindowOptions{Title: "Radar", Width: radarWidth, Height: radarHeight, UseContentSize: true, Hidden: true, Panel: true, Frameless: true, CornerRadius: radarCornerRadius, DisableResize: true, DisableShadow: runtime.GOOS == "darwin", DisableFullScreen: true, Page: mygo.PageOptions{TrustedOrigins: trusted, BackgroundThrottling: mygo.ThrottlingOff}})
		r := &radarWindow{window: win}
		a.radar = r
		win.OnClosed(func() {
			if r.timer != nil {
				r.timer.Stop()
			}
			if a.radar == r {
				a.radar = nil
			}
		})
		win.Page().OnWillNavigate(func(e *mygo.NavigateEvent) {
			if !allowedRadarNavigation(e.URL, a.connection.Frontend) {
				e.PreventDefault()
			}
		})
		win.Page().SetWindowOpenHandler(func(request mygo.WindowOpenRequest) *mygo.WindowOptions {
			go func() {
				if err := (&Desktop{a}).OpenExternal(request.URL); err != nil {
					log.Print(err)
				}
			}()
			return nil
		})
		win.Page().OnDidFailLoad(func(err *mygo.LoadError) { log.Printf("Radar: %v", err) })
		configureWebView(a.resources)
	}
	r := a.radar
	if r.timer != nil {
		r.timer.Stop()
	}
	r.window.Hide()
	r.window.SetVisibleOnAllWorkspaces(false)
	prepareRadarWindow(a.resources, r.window.NativeHandle())
	r.window.SetContentSize(radarWidth, radarHeight)
	a.radarRevision++
	r.token, r.revision, r.document, r.area = connection.Token, fmt.Sprint(a.radarRevision), "", area
	r.started = time.Now()
	u, err := url.Parse(a.connection.Frontend)
	if err != nil {
		return err
	}
	u.Path, u.RawQuery, u.Fragment = "/radar.html", "request="+r.revision, ""
	var timer *time.Timer
	timer = time.AfterFunc(30*time.Second, func() {
		appMain(func() {
			if a.radar == r && r.timer == timer {
				log.Printf("Radar page did not finish rendering (connected=%t)", r.document != "")
				a.closeRadar()
			}
		})
	})
	r.timer = timer
	return r.window.Page().LoadURL(u.String())
}

func allowedRadarNavigation(value, frontend string) bool {
	u, err := url.Parse(value)
	if err != nil || u.Path != "/radar.html" {
		return false
	}
	u.Path = "/"
	return allowedNavigation(u.String(), frontend)
}

func (r *Radar) owned(ctx context.Context, revision string) *radarWindow {
	a := r.app
	if ctx.Err() != nil || a.quitting || a.radar == nil || a.radar.revision != revision || mygo.CallerPage(ctx) != a.radar.window.Page() {
		return nil
	}
	return a.radar
}

func (r *Radar) Connect(ctx context.Context, revision, document string) (Connection, error) {
	var connection Connection
	var err error
	mygo.RunOnMain(func() {
		window := r.owned(ctx, revision)
		if window == nil || r.app.backendState != "ready" {
			err = errors.New("Radar connection requires its current application page")
			return
		}
		window.document = document
		connection = Connection{Backend: r.app.connection.Backend, Token: window.token}
	})
	return connection, err
}

func (r *Radar) Rendered(ctx context.Context, revision, document string) {
	mygo.RunOnMain(func() {
		window := r.owned(ctx, revision)
		if window == nil || window.document != document {
			return
		}
		if window.timer != nil {
			window.timer.Stop()
			window.timer = nil
		}
		width, height := window.window.Size()
		bounds := radarBounds(window.area, width, height)
		window.window.SetSize(bounds.Width, bounds.Height)
		window.window.SetPosition(bounds.X, bounds.Y)
		window.window.Show()
		window.window.Focus()
		log.Printf("Radar page ready in %s", time.Since(window.started))
	})
}

func (r *Radar) Close(ctx context.Context, revision string) {
	mygo.RunOnMain(func() {
		if r.owned(ctx, revision) != nil {
			r.app.closeRadar()
		}
	})
}

func (r *Radar) OpenApp(ctx context.Context, revision, href string) error {
	if !appRoute(href) {
		return errors.New("invalid NewsNext route")
	}
	var err error
	mygo.RunOnMain(func() {
		if r.owned(ctx, revision) == nil {
			err = errors.New("Radar window is unavailable")
			return
		}
		r.app.requestNavigation(href)
		r.app.showWindow()
		r.app.emitNavigationRequest()
	})
	return err
}
