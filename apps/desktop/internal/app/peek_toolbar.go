package app

import (
	"net"
	"net/url"
	"strings"
	"unicode/utf8"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	"newsnext/desktop/internal/app/locales"
)

var peekBackIcon = ui.MustParseSVG([]byte(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m14 6-6 6 6 6"/></svg>`))
var peekForwardIcon = ui.MustParseSVG([]byte(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m10 6 6 6-6 6"/></svg>`))
var peekReloadIcon = ui.MustParseSVG([]byte(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 7v5h-5M20 12a8 8 0 1 0-2 5M20 12l-3-5"/></svg>`))
var peekCloseIcon = ui.MustParseSVG([]byte(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="m7 7 10 10M17 7 7 17"/></svg>`))
var peekOpenIcon = ui.MustParseSVG([]byte(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 5h5v5m-8 3 8-8M10 5H5v14h14v-5"/></svg>`))
var peekWebsiteIcon = ui.MustParseSVG([]byte(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></svg>`))

func peekButton[V ui.StringValue](icon *ui.SVG, label V, loading func() bool) ui.Element {
	button := ui.ButtonBase().Style(s.Width(30), s.Height(30), s.Radius(15), s.TextColor(s.Palette.TextMuted),
		s.Hover(s.Background(s.Palette.SurfaceHover), s.TextColor(s.Palette.Text))).
		Label(label).Tooltip(label)
	button.Children(func() {
		if loading == nil {
			ui.Icon(icon).Style(s.Width(18), s.Height(18))
			return
		}
		hovered := ui.NewSignal(false)
		button.OnHover(hovered.Set)
		ui.Show(func() bool { return loading() && !hovered.Get() && !button.Focused() }, func() {
			ui.Spinner().Style(s.Width(16), s.Height(16)).PassThrough(true)
		}, func() {
			ui.Icon(icon).Style(s.Width(18), s.Height(18))
		})
	})
	return button
}

// Addresses without a scheme use HTTPS.
func peekAddressURL(value string) (string, bool) {
	value = strings.TrimSpace(value)
	if value == "" {
		return "", false
	}
	schemeEnd := strings.Index(value, "://")
	hasScheme := schemeEnd >= 0 && !strings.ContainsAny(value[:schemeEnd], "/?#")
	if strings.HasPrefix(value, "//") {
		value = "https:" + value
	} else if !hasScheme {
		address, err := url.Parse("https://" + value)
		if err != nil {
			return "", false
		}
		// Keep schemes such as javascript: and tel: out of the address bar,
		// while accepting website ports, localhost and bracketed IPv6.
		host := address.Hostname()
		if address.Port() != "" && !strings.EqualFold(host, "localhost") && !strings.Contains(host, ".") && net.ParseIP(host) == nil {
			return "", false
		}
		value = address.String()
	}
	return value, browserURL(value)
}

func (p *peekBrowser) toolbar() {
	page := p.view.Peek().Page()
	ui.Row().Style(s.Height(38), s.Padding(0, 0, 8), s.Gap(4), s.Align(s.Center)).Children(func() {
		peekButton(peekBackIcon, locales.PeekBack(), nil).Disabled(func() bool { return !p.navigation.Get().back }).OnClick(page.GoBack)
		peekButton(peekForwardIcon, locales.PeekForward(), nil).Disabled(func() bool { return !p.navigation.Get().forward }).OnClick(page.GoForward)
		peekButton(peekReloadIcon, locales.Reload(), func() bool { return p.navigation.Get().loading && p.failure.Get() == "" }).OnClick(p.reload)
		p.addressBar()
		p.readerButton()
		peekButton(peekOpenIcon, func() string { return locales.OpenBrowser() + "\n" + p.address.Get() }, nil).OnClick(p.openExternal)
		peekButton(peekCloseIcon, locales.PeekClose()+" (Esc)", nil).OnClick(p.window.Close)
	})
}

func (p *peekBrowser) addressBar() {
	ui.Show(p.addressEditing, func() {
		input := ui.TextInput(p.addressDraft)
		input.Placeholder(locales.PeekAddress()).
			OnTextKey(func(key ui.TextKey) bool {
				if key.Key != ui.KeyEscape || key.Mods != 0 {
					return false
				}
				p.resetAddressEdit()
				p.view.Peek().Focus()
				return true
			}).OnChange(func() { p.addressInvalid.Set(false) }).
			OnSubmit(func() {
				address, valid := peekAddressURL(p.addressDraft.Peek())
				p.addressInvalid.Set(!valid)
				if valid {
					if err := p.load(address); err != nil {
						p.failed(err.Error())
					}
					p.view.Peek().Focus()
				}
			})
		input.Style(s.Grow(1), s.MinWidth(0), s.Height(30), s.Padding(4, 10), s.Radius(8), s.Background(s.Palette.SurfaceHover),
			s.FontSize(12), s.BorderWidth(func() float32 {
				if p.addressInvalid.Get() {
					return 1
				}
				return 0
			}), s.BorderColor(s.Palette.Danger)).
			Label(locales.PeekAddress()).Invalid(p.addressInvalid).Tooltip(func() string {
			if p.addressInvalid.Get() {
				return locales.PeekInvalidAddress()
			}
			return ""
		}).OnFocus(func(focused bool) {
			if focused {
				input.SetTextSelection(0, utf8.RuneCountInString(p.addressDraft.Peek()))
			} else {
				p.resetAddressEdit()
			}
		}).AutoFocus()
	}, func() {
		ui.ButtonBase().Style(s.Grow(1), s.Shrink(1), s.MinWidth(0), s.Height(30), s.Padding(4, 8), s.Gap(8), s.Radius(8),
			s.Hover(s.Background(s.Palette.SurfaceHover)), s.Focused(s.Background(s.Palette.SurfaceHover))).
			Label(func() string { return locales.PeekAddress() + ": " + p.address.Get() }).Tooltip(p.address).
			OnClick(func() {
				p.addressDraft.Set(p.address.Peek())
				p.addressInvalid.Set(false)
				p.addressEditing.Set(true)
			}).Children(func() {
			ui.Show(func() bool { return p.metadata.icon.Get() != nil }, func() {
				ui.Image(func() ui.ImageSource { return p.metadata.icon.Get() }).Style(s.Width(16), s.Height(16), s.NoShrink(true), s.Radius(4))
			}, func() {
				ui.Icon(peekWebsiteIcon).Style(s.Width(16), s.Height(16), s.NoShrink(true), s.TextColor(s.Palette.TextMuted))
			})
			ui.Spans(func() []ui.Span {
				spans := []ui.Span{{Text: peekAddressHost(p.address.Get()), Style: s.Of(s.FontWeight(600), s.TextColor(s.Palette.Text))}}
				if title := p.metadata.title.Get(); title != "" {
					spans = append(spans, ui.Span{Text: "  " + title, Style: s.TextColor(s.Palette.TextMuted)})
				}
				return spans
			}).Style(s.Grow(1), s.MinWidth(0), s.FontSize(13), s.SingleLine(true))
		})
	})
}

func (p *peekBrowser) resetAddressEdit() {
	p.addressEditing.Set(false)
	p.addressInvalid.Set(false)
	p.addressDraft.Set(p.address.Peek())
}

func peekAddressHost(address string) string {
	parsed, err := url.Parse(address)
	if err != nil || parsed.Host == "" {
		return address
	}
	return parsed.Host
}
