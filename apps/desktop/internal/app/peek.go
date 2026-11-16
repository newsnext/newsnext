package app

import (
	"context"
	"errors"
	"net/url"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
	"newsnext/desktop/internal/app/locales"
)

// Peek owns an untrusted website surface, separate from the application page.
type peekBrowser struct {
	app            *desktopApp
	window         *mygo.Window
	view           *mygo.WebView
	address        string
	addressDraft   string
	addressEditing bool
	addressFocus   bool
	addressInvalid bool
	failure        string
	visible        bool
	closing        bool
	closeTimer     *time.Timer
	reader         peekReader
	metadata       peekMetadata
}

const peekCornerRadius = 24
const peekBorderWidth = 8
const peekPageCornerRadius = peekCornerRadius - peekBorderWidth
const peekFadeDuration = 150 * time.Millisecond
const peekInitialScale = .95

var peekEase = ui.CubicBezier(.25, .1, .25, 1) // CSS ease, matching DialogContent.

func peekPresence(c *ui.Context, visible, closing bool) (float64, bool) {
	if !visible {
		return 0, false
	}
	root := c.Root()
	ui.Local(root, "peek-presence", func() struct{} {
		root.Jump("peek-opacity", 0)
		return struct{}{}
	})
	target := float32(1)
	if closing {
		target = 0
	}
	opacity := root.AnimateTo("peek-opacity", target, ui.Animation{Duration: peekFadeDuration, Ease: peekEase})
	return float64(opacity), root.Settled("peek-opacity")
}

func browserURL(value string) bool {
	u, err := url.Parse(value)
	return err == nil && u.User == nil && u.Hostname() != "" && (u.Scheme == "http" || u.Scheme == "https")
}

func peekLayout(width, height int) mygo.Rectangle {
	margin := 48
	if width >= 1024 {
		margin = 176
	}
	frameWidth := min(1152, max(1, width-margin))
	return mygo.Rectangle{X: (width - frameWidth) / 2, Y: 24, Width: frameWidth, Height: max(1, height-48)}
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
		if p.visible {
			p.window.Show()
			p.view.Focus()
		}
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
	p.window.OnFocus(a.syncPeekMenu)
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
		p.metadata.stop()
		offResize()
		if a.peek == p {
			a.peek = nil
			a.syncPeekMenu()
		}
	})
	view, err := p.window.NewWebView(mygo.WebViewOptions{
		Page: mygo.PageOptions{
			Untrusted:       true,
			Session:         mygo.NewSession("peek"),
			SafariTabFocus:  true,
			SwipeNavigation: true,
			PinchZoom:       true,
			UserAgentSuffix: peekUserAgentSuffix(a.resources),
		},
		BackgroundColor: "light-dark(#f7f7f7, #171717)",
	})
	if err != nil {
		p.window.Close()
		return err
	}
	p.view = view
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
		p.metadata.stop()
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
		p.setAddress(address)
		p.metadata.reset()
		p.resetReader()
		p.window.Invalidate()
	})
	page.OnDOMReady(func() {
		p.reader.ready = true
		p.loadMetadata()
		p.applyReader()
		p.window.Invalidate()
	})
	page.OnDidFinishLoad(func() { p.window.Invalidate() })
	page.OnPageTitleUpdated(func(event *mygo.TitleEvent) {
		if p.failure != "" {
			return
		}
		if address := page.URL(); address != p.address {
			if page.IsLoading() || !browserURL(address) {
				return
			}
			p.setAddress(address)
		}
		p.metadata.title = peekTitle(event.Title)
		p.window.Invalidate()
	})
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
	p.window.OnReadyToShow(func() {
		if a.quitting {
			return
		}
		p.visible = true
		p.window.Show()
		p.window.Invalidate()
		view.Focus()
	})
	// A flyout needs placement before it can prepare its first frame.
	p.window.SetOpacity(.001)
	p.window.ShowInactive()
	p.window.Invalidate()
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
	p.metadata.stop()
	// Occluded windows may stop drawing before their exit finishes.
	var timer *time.Timer
	timer = time.AfterFunc(peekFadeDuration+100*time.Millisecond, func() {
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
	p.resetAddressEdit()
	p.resetReader()
	p.metadata.reset()
	p.window.Invalidate()
	return p.view.Page().LoadURL(address)
}

func (p *peekBrowser) setAddress(address string) {
	p.address = address
	if !p.addressEditing {
		p.addressDraft, p.addressInvalid = address, false
	}
}

func (p *peekBrowser) failed(message string) {
	p.reader.stop()
	p.metadata.reset()
	p.failure = message
	p.window.Invalidate()
}

func (p *peekBrowser) reload() {
	if p.failure != "" {
		if err := p.load(p.address); err != nil {
			p.failed(err.Error())
		}
		return
	}
	p.view.Page().Reload()
	p.window.Invalidate()
}

func (p *peekBrowser) openExternal() {
	address := p.address
	go func() {
		if err := (&Desktop{p.app}).OpenExternal(address); err != nil {
			mygo.RunOnMain(func() { p.failed(err.Error()) })
			return
		}
		p.window.Close()
	}()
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
	opacity, settled := peekPresence(c, p.visible, p.closing)
	if p.visible {
		p.window.SetOpacity(max(.001, opacity))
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
	scale := float32(peekInitialScale + (1-peekInitialScale)*opacity)
	ui.Box(c).Fill().Children(func() {
		if ui.Box(c).Absolute().Fill().Background(ui.RGBA(0, 0, 0, .75)).Clicked() {
			p.window.Update(p.window.Close)
		}
		if p.view == nil {
			return
		}
		ui.Column(c).Absolute().Left(float32(bounds.X)).Top(float32(bounds.Y)).
			Width(float32(bounds.Width)).Height(float32(bounds.Height)).Radius(peekCornerRadius).
			Scale(scale, scale).
			Border(peekBorderWidth, theme.Background).Background(theme.Background).
			Shadow(0, 25, 50, -12, ui.RGBA(0, 0, 0, .25)).Children(func() {
			p.toolbar(c)
			if p.failure != "" {
				ui.Column(c).Grow(1).Center().Padding(24).Gap(12).Children(func() {
					ui.Text(c, locales.PeekLoadFailed()).FontSize(18).Bold()
					ui.Text(c, p.failure).TextColor(theme.TextMuted)
					if ui.Button(c, locales.Reload()).Clicked() {
						p.window.Update(p.reload)
					}
				})
			} else {
				ui.WebView(c, p.view).Grow(1).Radius(peekPageCornerRadius)
			}
		})
	})
}
