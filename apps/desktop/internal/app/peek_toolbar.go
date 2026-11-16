package app

import (
	"net"
	"net/url"
	"strings"
	"unicode/utf8"

	"github.com/egoist/mygo/ui"
	"newsnext/desktop/internal/app/locales"
)

var peekBackIcon = ui.MustParseSVG([]byte(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m14 6-6 6 6 6"/></svg>`))
var peekForwardIcon = ui.MustParseSVG([]byte(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m10 6 6 6-6 6"/></svg>`))
var peekReloadIcon = ui.MustParseSVG([]byte(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 7v5h-5M20 12a8 8 0 1 0-2 5M20 12l-3-5"/></svg>`))
var peekCloseIcon = ui.MustParseSVG([]byte(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="m7 7 10 10M17 7 7 17"/></svg>`))
var peekOpenIcon = ui.MustParseSVG([]byte(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 5h5v5m-8 3 8-8M10 5H5v14h14v-5"/></svg>`))
var peekWebsiteIcon = ui.MustParseSVG([]byte(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></svg>`))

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
	theme := c.Theme()
	if !p.addressEditing {
		address := ui.ButtonBase(c.Key("address-summary")).Grow(1).Shrink(1).MinWidth(0).
			Height(30).Padding(4, 8).Gap(8).Radius(8).
			Label(locales.PeekAddress() + ": " + p.address).Tooltip(p.address)
		if address.Hovered() || address.Focused() {
			address.Background(theme.SurfaceHover)
		}
		address.Children(func() {
			if p.metadata.icon != nil {
				ui.Image(c, p.metadata.icon).Size(16, 16).Shrink(0).Radius(4)
			} else {
				ui.Icon(c, peekWebsiteIcon).Size(16, 16).Shrink(0).TextColor(theme.TextMuted)
			}
			spans := []ui.Span{{Text: peekAddressHost(p.address), Weight: 600, Color: theme.Text}}
			if p.metadata.title != "" {
				spans = append(spans, ui.Span{Text: "  " + p.metadata.title, Color: theme.TextMuted})
			}
			ui.RichText(c, spans...).Grow(1).MinWidth(0).FontSize(13).SingleLine()
		})
		if address.Clicked() {
			p.addressDraft, p.addressInvalid = p.address, false
			p.addressEditing, p.addressFocus = true, true
		}
		return
	}
	input := ui.TextInput(c.Key("address-editor"), &p.addressDraft).Grow(1).MinWidth(0).Height(30).
		Padding(4, 10).Radius(8).Background(theme.SurfaceHover).Border(0, ui.Transparent).
		FontSize(12).Label(locales.PeekAddress()).Placeholder(locales.PeekAddress()).
		OnTextKey(func(key ui.TextKey) bool {
			if key.Key != ui.KeyEscape || key.Mods != 0 {
				return false
			}
			p.cancelAddressEdit()
			return true
		})
	if p.addressFocus {
		input.Focus().SetTextSelection(0, utf8.RuneCountInString(p.addressDraft))
		p.addressFocus = false
	} else if !input.Focused() {
		p.resetAddressEdit()
		c.Services().Invalidate()
		return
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

func (p *peekBrowser) resetAddressEdit() {
	p.addressEditing, p.addressFocus, p.addressInvalid = false, false, false
	p.addressDraft = p.address
}

func (p *peekBrowser) cancelAddressEdit() {
	p.resetAddressEdit()
	p.window.Invalidate()
	p.view.Focus()
}

func peekAddressHost(address string) string {
	parsed, err := url.Parse(address)
	if err != nil || parsed.Host == "" {
		return address
	}
	return parsed.Host
}
