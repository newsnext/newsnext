package app

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"time"

	"github.com/egoist/mygo"
)

const radarPanelWidth, radarPanelHeight = 800, 660

func radarPanelBounds(area mygo.Rectangle) mygo.Rectangle {
	// Leave room for the tilted cards on both sides of the 400px preview.
	width, height := radarPanelWidth, radarPanelHeight
	if area.Width > 0 && area.Height > 0 {
		width, height = min(width, area.Width), min(height, area.Height)
	}
	return mygo.Rectangle{X: area.X + (area.Width-width)/2, Y: area.Y + (area.Height-height)/2, Width: width, Height: height}
}

func radarPanelOptions(target string) mygo.WindowOptions {
	return mygo.WindowOptions{
		Title: "Radar", URL: target, Panel: true, Hidden: true,
		Width: radarPanelWidth, Height: radarPanelHeight, Frameless: true, Transparent: true,
		DisableResize: true, DisableShadow: true,
		Page: mygo.PageOptions{SafariTabFocus: true, PreloadScript: "window.__NEWSNEXT_RADAR_PANEL__ = true;"},
	}
}

const radarIdleTimeout = 5 * time.Minute

type radarIdleTimer struct {
	timer *time.Timer
}

func (idle *radarIdleTimer) stop() {
	if idle.timer != nil {
		idle.timer.Stop()
		idle.timer = nil
	}
}

func (idle *radarIdleTimer) start(release func()) {
	idle.stop()
	// Stop cannot recall an expiry that is already queued on the UI thread.
	var timer *time.Timer
	timer = time.AfterFunc(radarIdleTimeout, func() {
		appMain(func() {
			if idle.timer == timer {
				idle.timer = nil
				release()
			}
		})
	})
	idle.timer = timer
}

func (a *desktopApp) cancelRadar() {
	a.radarIdle.stop()
	if a.radarCancel != nil {
		a.radarCancel()
		a.radarCancel = nil
	}
}

func (a *desktopApp) destroyRadarPanel() {
	a.cancelRadar()
	if w := a.radarPanel; w != nil {
		a.radarPanel, a.radarOrigin = nil, ""
		w.Destroy()
	}
}

func (a *desktopApp) ensureRadarPanel(origin, target string) *mygo.Window {
	if a.radarPanel != nil && a.radarOrigin == origin {
		return a.radarPanel
	}
	a.destroyRadarPanel()
	w := mygo.NewWindow(radarPanelOptions(target))
	a.radarPanel, a.radarOrigin = w, origin
	hide := func() {
		if a.radarPanel == w && !a.quitting {
			a.cancelRadar()
			if w.IsVisible() {
				w.Hide()
			}
			a.radarIdle.start(func() {
				if a.radarPanel == w && !a.quitting && !w.IsVisible() {
					a.destroyRadarPanel()
				}
			})
		}
	}
	w.OnBlur(hide)
	w.OnClose(func(e *mygo.CloseEvent) {
		if !a.quitting {
			e.PreventDefault()
			hide()
		}
	})
	w.OnClosed(func() {
		if a.radarPanel == w {
			a.cancelRadar()
			a.radarPanel, a.radarOrigin = nil, ""
		}
	})
	// Keep the panel document local without granting the page native bindings.
	w.Page().OnWillNavigate(func(e *mygo.NavigateEvent) {
		if e.URL == target {
			return
		}
		e.PreventDefault()
		// Intercept dismissal without closing the WebKit document. Calling
		// window.close() can leave the reused page unable to start a fetch.
		if e.URL == target+"?close" {
			hide()
		} else if e.UserInitiated && browserURL(e.URL) {
			go openWebExternal(e.URL)
		}
	})
	w.Page().SetWindowOpenHandler(func(req mygo.WindowOpenRequest) *mygo.WindowOptions {
		if req.UserInitiated && browserURL(req.URL) {
			go openWebExternal(req.URL)
		}
		return nil
	})
	return w
}

type radarLaunch struct {
	Origin string `json:"origin"`
	Ticket string `json:"ticket"`
}

var radarTicketPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{43}$`)

func (a *desktopApp) openRadar(launch radarLaunch) {
	local, _ := a.webAccessAddresses()
	if a.quitting || local == "" || !a.connections.web.Enabled || launch.Origin != local || !radarTicketPattern.MatchString(launch.Ticket) {
		return
	}
	a.presentRadar(local, "newsnext-radar", launch.Ticket)
}

func (a *desktopApp) presentRadar(local, event, detail string) {
	target, err := mainWindowURL(local, "/radar.html")
	if err != nil {
		a.report(err)
		return
	}
	display := mygo.Screen.DisplayNearestPoint(mygo.Screen.CursorScreenPoint())
	w := a.ensureRadarPanel(local, target)
	w.SetBounds(radarPanelBounds(display.WorkArea))
	a.cancelRadar()
	launchCtx, cancel := context.WithCancel(a.ctx)
	a.radarCancel = cancel
	page := w.Page()
	// A cold document accepts the event only once the root listener is mounted.
	script := fmt.Sprintf(`location.href === %q && !window.dispatchEvent(new CustomEvent(%q, {cancelable:true, detail:%q}))`, target, event, detail)
	go func() {
		defer cancel()
		ctx, timeout := context.WithTimeout(launchCtx, 15*time.Second)
		defer timeout()
		for {
			if errors.Is(ctx.Err(), context.Canceled) {
				return
			}
			if delivered, _ := page.EvalContext(ctx, script); delivered == true {
				appMain(func() {
					if launchCtx.Err() == nil && a.radarPanel == w && !a.quitting {
						w.Show()
					}
				})
				return
			}
			select {
			case <-ctx.Done():
				if errors.Is(ctx.Err(), context.DeadlineExceeded) {
					appMain(func() {
						if launchCtx.Err() != nil || a.radarPanel != w {
							return
						}
						if !w.IsVisible() {
							a.destroyRadarPanel()
						}
						a.report(errors.New("Radar did not finish loading"))
					})
				}
				return
			case <-time.After(100 * time.Millisecond):
			}
		}
	}()
}
