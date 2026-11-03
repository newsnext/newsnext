package main

import (
	"net"
	"net/url"
	"strings"

	"github.com/egoist/mygo/ui"
	"newsnext/desktop/src/locales"
)

var peekBackIcon = ui.MustParseSVG([]byte(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m14 6-6 6 6 6"/></svg>`))
var peekForwardIcon = ui.MustParseSVG([]byte(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m10 6 6 6-6 6"/></svg>`))
var peekReloadIcon = ui.MustParseSVG([]byte(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 7v5h-5M20 12a8 8 0 1 0-2 5M20 12l-3-5"/></svg>`))
var peekCloseIcon = ui.MustParseSVG([]byte(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="m7 7 10 10M17 7 7 17"/></svg>`))
var peekOpenIcon = ui.MustParseSVG([]byte(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 5h5v5m-8 3 8-8M10 5H5v14h14v-5"/></svg>`))

func peekButton(c *ui.Context, icon *ui.SVG, label string, loading bool) ui.Element {
	theme := c.Theme()
	button := ui.ButtonBase(c).Size(30, 30).Radius(15).
		TextColor(theme.TextMuted).Label(label).Tooltip(label)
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

func (p *peekBrowser) toolbar(c *ui.Context) {
	page := p.view.Page()
	ui.Row(c).Height(38).Padding(0, 0, 8).Gap(4).AlignItems(ui.Center).Children(func() {
		if peekButton(c, peekBackIcon, locales.PeekBack(), false).Disabled(!page.CanGoBack()).Clicked() {
			p.window.Update(page.GoBack)
		}
		if peekButton(c, peekForwardIcon, locales.PeekForward(), false).Disabled(!page.CanGoForward()).Clicked() {
			p.window.Update(page.GoForward)
		}
		if peekButton(c, peekReloadIcon, locales.Reload(), page.IsLoading() && p.failure == "").Clicked() {
			p.window.Update(p.reload)
		}
		p.addressBar(c)
		p.readerButton(c)
		if peekButton(c, peekOpenIcon, locales.OpenBrowser()+"\n"+p.address, false).Clicked() {
			p.openExternal()
		}
		if peekButton(c, peekCloseIcon, locales.PeekClose()+" (Esc)", false).Clicked() {
			p.window.Update(p.window.Close)
		}
	})
}

func (p *peekBrowser) addressBar(c *ui.Context) {
	if !p.addressEditing {
		p.addressDraft, p.addressInvalid = p.address, false
	}
	theme := c.Theme()
	input := ui.TextInput(c, &p.addressDraft).Grow(1).MinWidth(0).Height(30).
		Padding(4, 10).Radius(8).Background(theme.SurfaceHover).Border(0, ui.Transparent).
		FontSize(12).Label(locales.PeekAddress()).Placeholder(locales.PeekAddress())
	wasEditing := p.addressEditing
	p.addressEditing = input.Focused()
	if wasEditing && !p.addressEditing {
		p.addressDraft, p.addressInvalid = p.address, false
		p.window.Invalidate()
	}
	if input.Changed() {
		p.addressInvalid = false
	}
	if input.Submitted() {
		address, valid := peekAddressURL(p.addressDraft)
		p.addressInvalid = !valid
		if valid {
			p.window.Update(func() {
				if err := p.load(address); err != nil {
					p.failed(err.Error())
				}
				p.view.Focus()
			})
		}
	}
	if p.addressInvalid {
		input.Border(1, theme.Danger).Tooltip(locales.PeekInvalidAddress())
	}
}
