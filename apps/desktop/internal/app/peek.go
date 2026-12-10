package app

import (
	"context"
	"errors"
	"net/url"
	"time"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	"newsnext/desktop/internal/app/locales"
)

// Peek owns an untrusted website surface, separate from the application page.
type peekBrowser struct {
	app                            *desktopApp
	window                         *mygo.Window
	view                           *ui.Signal[*mygo.WebView]
	address, addressDraft, failure *ui.Signal[string]
	addressEditing, addressInvalid *ui.Signal[bool]
	presence                       *ui.Signal[peekVisibility]
	navigation                     *ui.Signal[peekNavigation]
	closeTimer                     *time.Timer
	reader                         peekReader
	metadata                       peekMetadata
}

type peekVisibility uint8

const (
	peekHidden peekVisibility = iota
	peekVisible
	peekClosing
)

type peekNavigation struct {
	back, forward, loading bool
}

func newPeekBrowser(a *desktopApp) *peekBrowser {
	return &peekBrowser{
		app: a, view: ui.NewSignal[*mygo.WebView](nil),
		address: ui.NewSignal(""), addressDraft: ui.NewSignal(""), failure: ui.NewSignal(""),
		addressEditing: ui.NewSignal(false), addressInvalid: ui.NewSignal(false),
		presence: ui.NewSignal(peekHidden), navigation: ui.NewSignal(peekNavigation{}),
		reader:   peekReader{state: ui.NewSignal(peekReaderState{})},
		metadata: peekMetadata{title: ui.NewSignal(""), icon: ui.NewSignal[*ui.Bitmap](nil)},
	}
}

const peekCornerRadius = 24
const peekBorderWidth = 8
const peekPageCornerRadius = peekCornerRadius - peekBorderWidth
const peekFadeDuration = 150 * time.Millisecond
const peekInitialScale = .95

var peekEase = ui.CubicBezier(.25, .1, .25, 1) // CSS ease, matching DialogContent.

func peekPresence(presence *ui.Signal[peekVisibility]) *ui.Animated {
	return ui.AnimateTo(func() float32 {
		if presence.Get() == peekVisible {
			return 1
		}
		return 0
	}, ui.Animation{Duration: peekFadeDuration, Ease: peekEase})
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
		p.stopCloseTimer()
		if p.presence.Peek() != peekHidden {
			p.presence.Set(peekVisible)
			p.window.Show()
			p.view.Peek().Focus()
		}
		return p.load(value)
	}
	p := newPeekBrowser(a)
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
		p.presence.Set(peekHidden)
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
	p.view.Set(view)
	page := view.Page()
	page.OnWillNavigate(func(event *mygo.NavigateEvent) {
		if !browserURL(event.URL) {
			event.PreventDefault()
			if event.UserInitiated {
				go (&Desktop{a}).OpenExternal(event.URL)
			}
			return
		}
		p.failure.Set("")
		p.reader.stop()
		p.reader.state.Update(func(state peekReaderState) peekReaderState { state.ready = false; return state })
		p.metadata.stop()
		p.syncNavigation(true)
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
		p.syncNavigation(page.IsLoading())
	})
	page.OnDOMReady(func() {
		p.reader.state.Update(func(state peekReaderState) peekReaderState { state.ready = true; return state })
		p.loadMetadata()
		p.applyReader()
		p.syncNavigation(page.IsLoading())
	})
	page.OnDidFinishLoad(func() { p.syncNavigation(false) })
	page.OnPageTitleUpdated(func(event *mygo.TitleEvent) {
		if p.failure.Peek() != "" {
			return
		}
		if address := page.URL(); address != p.address.Peek() {
			if page.IsLoading() || !browserURL(address) {
				return
			}
			p.setAddress(address)
		}
		p.metadata.title.Set(peekTitle(event.Title))
	})
	offTheme := mygo.Theme.OnUpdated(func() {
		if p.presence.Peek() == peekVisible && p.app.readerSites[p.reader.site] && p.reader.state.Peek().ready && p.failure.Peek() == "" {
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
		p.presence.Set(peekVisible)
		p.window.Show()
		view.Focus()
	})
	// A flyout needs placement before it can prepare its first frame.
	p.window.SetOpacity(.001)
	p.window.ShowInactive()
	return nil
}

func (p *peekBrowser) stopCloseTimer() {
	if p.closeTimer != nil {
		p.closeTimer.Stop()
		p.closeTimer = nil
	}
}

func (p *peekBrowser) close(event *mygo.CloseEvent) {
	if p.presence.Peek() == peekHidden || p.app.quitting {
		return
	}
	event.PreventDefault()
	if p.presence.Peek() == peekClosing {
		return
	}
	p.reader.stop()
	p.metadata.stop()
	// Occluded windows may stop drawing before their exit finishes.
	var timer *time.Timer
	timer = time.AfterFunc(peekFadeDuration+100*time.Millisecond, func() {
		mygo.RunOnMain(func() {
			if p.closeTimer == timer && p.presence.Peek() == peekClosing {
				p.window.Destroy()
			}
		})
	})
	p.closeTimer = timer
	p.presence.Set(peekClosing)
}

func (p *peekBrowser) load(address string) error {
	p.address.Set(address)
	p.failure.Set("")
	p.resetAddressEdit()
	p.resetReader()
	p.metadata.reset()
	p.syncNavigation(true)
	return p.view.Peek().Page().LoadURL(address)
}

func (p *peekBrowser) setAddress(address string) {
	p.address.Set(address)
	if !p.addressEditing.Peek() {
		p.addressDraft.Set(address)
		p.addressInvalid.Set(false)
	}
}

func (p *peekBrowser) failed(message string) {
	p.reader.stop()
	p.metadata.reset()
	p.failure.Set(message)
	p.syncNavigation(false)
}

func (p *peekBrowser) reload() {
	if p.failure.Peek() != "" {
		if err := p.load(p.address.Peek()); err != nil {
			p.failed(err.Error())
		}
		return
	}
	p.syncNavigation(true)
	p.view.Peek().Page().Reload()
}

func (p *peekBrowser) openExternal() {
	address := p.address.Peek()
	go func() {
		err := (&Desktop{p.app}).OpenExternal(address)
		mygo.RunOnMain(func() {
			if p.app.peek != p || p.presence.Peek() != peekVisible || p.address.Peek() != address {
				return
			}
			if err != nil {
				p.failed(err.Error())
			} else {
				p.window.Close()
			}
		})
	}()
}

func (p *peekBrowser) syncNavigation(loading bool) {
	page := p.view.Peek().Page()
	p.navigation.Set(peekNavigation{back: page.CanGoBack(), forward: page.CanGoForward(), loading: loading})
}

func peekTheme(dark bool, textScale float64) *ui.Theme {
	theme := ui.LightTheme()
	theme.Background, theme.Text, theme.TextMuted = s.Hex("#f7f7f7"), s.Hex("#404040"), s.Hex("#525252")
	theme.Border = s.RGBA(64, 64, 64, .12)
	if dark {
		theme = ui.DarkTheme()
		theme.Background, theme.Text, theme.TextMuted = s.Hex("#171717"), s.Hex("#d4d4d4"), s.Hex("#a3a3a3")
		theme.Border = s.RGBA(255, 255, 255, .06)
	}
	theme.FontSize = 14 * float32(textScale)
	theme.SurfaceHover = s.RGBA(163, 163, 163, .1)
	return theme
}

func (p *peekBrowser) content() {
	c := ui.Current()
	ui.Watch(func() float64 { return float64(c.Preferences().TextScale) }, func(scale, _ float64) {
		c.SetThemes(peekTheme(false, scale), peekTheme(true, scale))
	})
	c.Root().Style(s.Background(s.Transparent))
	opacity := peekPresence(p.presence)
	ui.Watch(func() float64 { return float64(opacity.Get()) }, func(value, _ float64) {
		if p.presence.Peek() != peekHidden {
			p.window.SetOpacity(max(.001, value))
		}
	})
	ui.Watch(func() bool { return p.presence.Get() == peekClosing && opacity.Settled() && opacity.Get() == 0 }, func(ready, _ bool) {
		if ready {
			timer := p.closeTimer
			c.Post(func() {
				if p.presence.Peek() == peekClosing && p.closeTimer == timer {
					p.window.Destroy()
				}
			})
		}
	})
	bounds := ui.NewMemo(func() mygo.Rectangle {
		size := c.Size().Get()
		return peekLayout(int(size.Width), int(size.Height))
	})
	ui.Box().Style(s.Width(s.Fill), s.Height(s.Fill)).Children(func() {
		ui.Box().Style(s.Position(s.Absolute), s.Width(s.Fill), s.Height(s.Fill), s.Background(s.RGBA(0, 0, 0, .75))).
			OnClick(func() { p.window.Close() })
		ui.DynamicOn(p.view.Get, func(view *mygo.WebView) {
			if view == nil {
				return
			}
			ui.Column().Style(s.Position(s.Absolute),
				s.Left(func() float32 { return float32(bounds.Get().X) }), s.Top(func() float32 { return float32(bounds.Get().Y) }),
				s.Width(func() float32 { return float32(bounds.Get().Width) }), s.Height(func() float32 { return float32(bounds.Get().Height) }),
				s.Radius(peekCornerRadius), s.BorderWidth(peekBorderWidth), s.BorderColor(s.Palette.Background), s.Background(s.Palette.Background),
				s.Dynamic(func() s.Attr {
					scale := peekInitialScale + (1-peekInitialScale)*opacity.Get()
					return s.Scale(scale)
				}), s.Shadow(s.BoxShadow{Y: 25, Blur: 50, Spread: -12, Color: s.RGBA(0, 0, 0, .25)})).Children(func() {
				p.toolbar()
				failed := func() bool { return p.failure.Get() != "" }
				ui.WebView(view).Style(s.Grow(1), s.Radius(peekPageCornerRadius)).Hidden(failed)
				ui.Show(failed, func() {
					ui.Column().Style(s.Grow(1), s.Align(s.Center), s.Justify(s.Center),
						s.Padding(24), s.Gap(12)).Children(func() {
						ui.Text(locales.PeekLoadFailed()).Style(s.FontSize(18), s.FontWeight(s.Bold))
						ui.Text(p.failure).Style(s.TextColor(s.Palette.TextMuted))
						ui.Button(locales.Reload()).OnClick(p.reload)
					})
				})
			})
		})
	})
}
