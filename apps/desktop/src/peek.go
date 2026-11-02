package main

import (
	"context"
	"errors"
	"net/url"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
	"newsnext/desktop/src/locales"
)

// Peek owns an untrusted website surface, separate from the application page.
type peekBrowser struct {
	app                *desktopApp
	window             *mygo.Window
	view               *mygo.WebView
	address            string
	failure            string
	visible            bool
	closing            bool
	closeTimer         *time.Timer
	reader             peekReader
	nativePresentation bool
}

const peekCornerRadius = 24
const peekContentDuration = 100 * time.Millisecond
const peekBackdropDuration = 150 * time.Millisecond

var peekEase = ui.CubicBezier(.25, .1, .25, 1) // CSS ease, matching DialogContent.

type peekPose struct {
	opacity         float64
	backdropOpacity float64
	scale           float64
}

func peekPresence(c *ui.Context, closing bool) (peekPose, bool) {
	root := c.Root()
	ui.Local(root, "peek-presence", func() struct{} {
		root.Jump("peek-content", 0)
		root.Jump("peek-backdrop", 0)
		return struct{}{}
	})
	target := float32(1)
	if closing {
		target = 0
	}
	progress := root.AnimateTo("peek-content", target, ui.Animation{Duration: peekContentDuration, Ease: peekEase})
	backdrop := root.AnimateTo("peek-backdrop", target, ui.Animation{Duration: peekBackdropDuration, Ease: peekEase})
	pose := peekPose{opacity: float64(progress), backdropOpacity: float64(backdrop), scale: .95 + .05*float64(progress)}
	if c.Preferences().ReduceMotion {
		pose.scale = 1
	}
	return pose, root.Settled("peek-content") && root.Settled("peek-backdrop")
}

func browserURL(value string) bool {
	u, err := url.Parse(value)
	return err == nil && u.User == nil && u.Hostname() != "" && (u.Scheme == "http" || u.Scheme == "https")
}

func peekLayout(width, height int) mygo.Rectangle {
	margin := 112
	if width >= 1024 {
		margin = 176
	}
	pageWidth := min(1152, max(1, width-margin))
	return mygo.Rectangle{X: (width - pageWidth) / 2, Y: 24, Width: pageWidth, Height: max(1, height-48)}
}

func (d *Desktop) OpenPeek(ctx context.Context, value string) error {
	var err error
	mygo.RunOnMain(func() {
		if ctx.Err() != nil || d.app.window == nil || mygo.CallerPage(ctx) != d.app.window.Page() {
			err = errors.New("Peek requires the application page")
			return
		}
		err = d.app.openPeek(value)
	})
	return err
}

func (a *desktopApp) openLink(value string) {
	if browserURL(value) {
		if err := a.openPeek(value); err != nil {
			a.report(err)
		}
	} else {
		go (&Desktop{a}).OpenExternal(value)
	}
}

func (a *desktopApp) openPeek(value string) error {
	if !browserURL(value) {
		return errors.New("Peek requires an HTTP or HTTPS URL")
	}
	if a.quitting || a.window == nil {
		return errors.New("the application window is unavailable")
	}
	if a.peek != nil {
		p := a.peek
		p.closing = false
		p.stopCloseTimer()
		p.window.Show()
		p.view.Focus()
		return p.load(value)
	}
	p := &peekBrowser{app: a}
	width, height := a.window.ContentSize()
	p.window = mygo.NewFlyout(mygo.FlyoutOptions{
		Parent: a.window, Anchor: mygo.Rectangle{X: width / 2}, Placement: mygo.PlacementBottom,
		Width: width, Height: height, Hidden: true, Focusable: true,
		CornerRadius: 10, Content: ui.View(p.content),
	})
	a.peek = p
	a.syncPeekMenu()
	p.window.OnClose(p.close)
	offResize := a.window.OnResize(func() {
		width, height := a.window.ContentSize()
		p.window.SetAnchor(mygo.Rectangle{X: width / 2})
		p.window.SetSize(width, height)
	})
	p.window.OnClosed(func() {
		p.visible = false
		p.stopCloseTimer()
		p.reader.stop()
		offResize()
		if a.peek == p {
			a.peek = nil
			a.syncPeekMenu()
		}
	})
	view, err := p.window.NewWebView(mygo.WebViewOptions{
		Page:            mygo.PageOptions{Untrusted: true, Session: mygo.NewSession("peek"), SwipeNavigation: true, PinchZoom: true, UserAgentSuffix: peekUserAgentSuffix(a.resources)},
		BackgroundColor: "light-dark(#f7f7f7, #171717)",
	})
	if err != nil {
		p.window.Close()
		return err
	}
	p.view = view
	p.nativePresentation = preparePeekWindow(a.resources, p.window, peekCornerRadius)
	page := view.Page()
	page.OnWillNavigate(func(event *mygo.NavigateEvent) {
		if !browserURL(event.URL) {
			event.PreventDefault()
			if event.UserInitiated {
				go (&Desktop{a}).OpenExternal(event.URL)
			}
			return
		}
		p.failure = ""
		p.reader.stop()
		p.window.Invalidate()
	})
	page.SetWindowOpenHandler(func(request mygo.WindowOpenRequest) *mygo.WindowOptions {
		if request.UserInitiated {
			if browserURL(request.URL) {
				if err := p.load(request.URL); err != nil {
					p.failed(err.Error())
				}
			} else {
				go (&Desktop{a}).OpenExternal(request.URL)
			}
		}
		return nil
	})
	page.OnDidNavigate(func(address string) {
		p.address = address
		p.resetReader()
		p.window.Invalidate()
	})
	page.OnDOMReady(func() {
		p.reader.ready = true
		p.applyReader()
		p.window.Invalidate()
	})
	page.OnDidFinishLoad(func() { p.window.Invalidate() })
	offTheme := mygo.Theme.OnUpdated(func() {
		if p.visible && !p.closing && p.app.readerSites[p.reader.site] && p.reader.ready && p.failure == "" {
			p.applyReader()
		}
	})
	p.window.OnClosed(offTheme)
	page.OnDidFailLoad(func(failure *mygo.LoadError) { p.failed(failure.Description) })
	page.OnRenderProcessGone(func(string) { p.failed(locales.PeekPageStopped()) })
	if err := p.load(value); err != nil {
		p.window.Close()
		return err
	}
	p.visible = true
	// Keep frames eligible while the native UI starts the fade on its first frame.
	p.window.SetOpacity(.001)
	p.window.Show()
	p.window.Invalidate()
	view.Focus()
	return nil
}

func (p *peekBrowser) stopCloseTimer() {
	if p.closeTimer != nil {
		p.closeTimer.Stop()
		p.closeTimer = nil
	}
}

func (p *peekBrowser) close(event *mygo.CloseEvent) {
	if !p.visible || p.app.quitting {
		return
	}
	event.PreventDefault()
	if p.closing {
		return
	}
	p.closing = true
	p.reader.stop()
	// Occluded windows may stop drawing before their exit finishes.
	var timer *time.Timer
	timer = time.AfterFunc(peekBackdropDuration+100*time.Millisecond, func() {
		mygo.RunOnMain(func() {
			if p.closeTimer == timer && p.closing {
				p.window.Destroy()
			}
		})
	})
	p.closeTimer = timer
	p.window.Invalidate()
}

func (p *peekBrowser) load(address string) error {
	p.address, p.failure = address, ""
	p.resetReader()
	p.window.Invalidate()
	return p.view.Page().LoadURL(address)
}

func (p *peekBrowser) failed(message string) {
	p.reader.stop()
	p.failure = message
	p.window.Invalidate()
}

func (p *peekBrowser) reload() {
	p.failure = ""
	p.view.Page().Reload()
	p.window.Invalidate()
}

func (p *peekBrowser) openExternal() {
	address := p.address
	if current := p.view.Page().URL(); browserURL(current) {
		address = current
	}
	go func() {
		if err := (&Desktop{p.app}).OpenExternal(address); err != nil {
			mygo.RunOnMain(func() { p.failed(err.Error()) })
			return
		}
		p.window.Close()
	}()
}

var peekCloseIcon = ui.MustParseSVG([]byte(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="m7 7 10 10M17 7 7 17"/></svg>`))
var peekOpenIcon = ui.MustParseSVG([]byte(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 5h5v5m-8 3 8-8M10 5H5v14h14v-5"/></svg>`))

func peekButton(c *ui.Context, icon *ui.SVG, label string, loading bool) ui.Element {
	theme := c.Theme()
	button := ui.ButtonBase(c).Size(30, 30).Radius(15).Background(theme.Background).
		TextColor(theme.TextMuted).Shadow(0, 2, 8, 0, ui.RGBA(0, 0, 0, .16)).Label(label).Tooltip(label)
	hovered := button.Hovered()
	if hovered {
		button.Background(theme.SurfaceHover).TextColor(theme.Text)
	}
	button.Children(func() {
		if loading && !hovered && !button.Focused() {
			ui.Spinner(c).Size(16, 16).PassThrough()
		} else {
			ui.Icon(c, icon).Size(18, 18)
		}
	})
	return button
}

func (p *peekBrowser) content(c *ui.Context) {
	theme := *c.Theme()
	theme.FontSize = 14 * c.Preferences().TextScale
	// Match the shared Web dialog's background and foreground.
	if theme.Dark {
		theme.Background, theme.Text, theme.TextMuted = ui.Hex("#171717"), ui.Hex("#d4d4d4"), ui.Hex("#a3a3a3")
		theme.Border = ui.RGBA(255, 255, 255, .06)
	} else {
		theme.Background, theme.Text, theme.TextMuted = ui.Hex("#f7f7f7"), ui.Hex("#404040"), ui.Hex("#525252")
		theme.Border = ui.RGBA(64, 64, 64, .12)
	}
	theme.SurfaceHover = ui.RGBA(163, 163, 163, .1)
	c.SetTheme(&theme)
	// The default native UI root would hide the main page behind an opaque fill.
	c.Root().Background(ui.Transparent)
	if p.visible {
		pose, settled := peekPresence(c, p.closing)
		if p.nativePresentation {
			setPeekPresentation(p.window, pose.scale, pose.opacity, pose.backdropOpacity)
			p.window.SetOpacity(1)
		} else {
			p.window.SetOpacity(max(.001, pose.backdropOpacity))
		}
		if p.closing && settled {
			timer := p.closeTimer
			p.window.Update(func() {
				if p.visible && p.closing && p.closeTimer == timer {
					p.window.Destroy()
				}
			})
		}
	}
	width, height := c.Size()
	bounds := peekLayout(int(width), int(height))
	ui.Box(c).Fill().Children(func() {
		alpha := float32(.75)
		if p.nativePresentation {
			alpha = 0
		}
		if ui.Box(c).Absolute().Fill().Background(ui.RGBA(0, 0, 0, alpha)).Clicked() {
			p.window.Update(p.window.Close)
		}
		if p.view == nil {
			return
		}
		page := p.view.Page()
		ui.Column(c).Absolute().Left(float32(bounds.X)).Top(float32(bounds.Y)).
			Width(float32(bounds.Width)).Height(float32(bounds.Height)).Radius(peekCornerRadius).
			Background(theme.Background).Shadow(0, 25, 50, -12, ui.RGBA(0, 0, 0, .25)).Children(func() {
			if p.failure != "" {
				ui.Column(c).Grow(1).Center().Padding(24).Gap(12).Children(func() {
					ui.Text(c, locales.PeekLoadFailed()).FontSize(18).Bold()
					ui.Text(c, p.failure).TextColor(theme.TextMuted)
					if ui.Button(c, locales.Reload()).Clicked() {
						if err := p.load(p.address); err != nil {
							p.failed(err.Error())
						}
					}
				})
			} else {
				ui.WebView(c, p.view).Grow(1).Radius(peekCornerRadius)
			}
		})
		ui.Column(c).Absolute().Left(float32(bounds.X + bounds.Width + 12)).Top(float32(bounds.Y + 4)).Gap(8).Children(func() {
			if peekButton(c, peekCloseIcon, locales.PeekClose()+" (Esc)", page.IsLoading() && p.failure == "").Clicked() {
				p.window.Update(p.window.Close)
			}
			if peekButton(c, peekOpenIcon, locales.OpenBrowser()+"\n"+p.address, false).Clicked() {
				p.openExternal()
			}
			p.readerButton(c)
		})
	})
}
