package app

import (
	"context"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/MoeForge/moego/json"
	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
	"newsnext/desktop/internal/app/locales"
)

type peekReader struct {
	site        string
	ready       bool
	busy        bool
	unavailable bool
	script      string
	sequence    uint64
	cancel      context.CancelFunc
}

func (r *peekReader) stop() {
	r.sequence++
	r.busy = false
	if r.cancel != nil {
		r.cancel()
		r.cancel = nil
	}
}

func readerSite(address string) string {
	u, err := url.Parse(address)
	if err != nil || u.User != nil || (u.Scheme != "http" && u.Scheme != "https") {
		return ""
	}
	return strings.TrimSuffix(strings.ToLower(u.Hostname()), ".")
}

func (p *peekBrowser) resetReader() {
	p.reader.stop()
	p.reader.site = readerSite(p.address)
	p.reader.ready, p.reader.unavailable = false, false
}

func (p *peekBrowser) setReaderEnabled(enabled bool) {
	if err := p.app.setReaderSite(p.reader.site, enabled); err != nil {
		p.app.report(err)
		return
	}
	p.applyReader()
}

func (p *peekBrowser) applyReader() {
	r := &p.reader
	r.stop()
	r.unavailable = false
	enabled := p.app.readerSites[r.site]
	if enabled && r.script == "" {
		script, err := os.ReadFile(filepath.Join(p.app.resources, "app", "peek-reader.js"))
		if err != nil {
			log.Printf("Peek reader: %v", err)
			r.unavailable = true
			p.window.Invalidate()
			return
		}
		r.script = string(script)
	}
	prefs := mygo.Theme.Preferences()
	options, _ := json.Marshal(struct {
		Enabled      bool    `json:"enabled"`
		Dark         bool    `json:"dark"`
		ReduceMotion bool    `json:"reduceMotion"`
		TextScale    float64 `json:"textScale"`
		Label        string  `json:"label"`
		URL          string  `json:"url"`
		Sequence     uint64  `json:"sequence"`
	}{enabled, mygo.Theme.IsDark(), prefs.ReduceMotion, prefs.TextScale, locales.PeekReader(), p.view.Page().URL(), r.sequence})
	// Eval calls can reach the page after a newer request or a navigation.
	code := "const request = " + string(options) + `;
if (location.href !== request.url || (window.__newsnextReaderRequest ?? -1) > request.sequence) return false;
window.__newsnextReaderRequest = request.sequence;
if (!window.__newsnextReader) {
  if (!request.enabled) return false;
` + r.script + "\n}\nreturn await window.__newsnextReader(request);"
	ctx, cancel := context.WithTimeout(p.app.ctx, 10*time.Second)
	r.cancel, r.busy = cancel, true
	sequence := r.sequence
	p.window.Invalidate()
	go func() {
		defer cancel()
		var result any
		err := ctx.Err()
		if err == nil {
			result, err = p.view.Page().EvalContext(ctx, code)
		}
		mygo.RunOnMain(func() {
			if !p.visible || p.app.peek != p || r.sequence != sequence {
				return
			}
			r.cancel, r.busy = nil, false
			active, _ := result.(bool)
			r.unavailable = p.app.readerSites[r.site] && !active
			if err != nil {
				log.Printf("Peek reader: %v", err)
			}
			p.window.Invalidate()
		})
	}()
}

var peekReaderIcon = ui.MustParseSVG([]byte(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M5 5h14M5 10h14M5 15h14M5 20h8"/></svg>`))

func (p *peekBrowser) readerButton(c *ui.Context) {
	enabled := p.app.readerSites[p.reader.site]
	state := locales.PeekReaderOff()
	if enabled {
		state = locales.PeekReaderAlways()
	}
	label := locales.PeekReader() + ": " + state
	if p.reader.unavailable {
		label += "\n" + locales.PeekReaderUnavailable()
	}
	button := peekButton(c, peekReaderIcon, label, p.reader.busy)
	theme := c.Theme()
	if enabled {
		button.TextColor(theme.Text).Background(theme.SurfaceHover)
		if button.Hovered() {
			button.Background(theme.SurfacePressed)
		}
	}
	if button.Disabled(!p.reader.ready || p.failure != "").Clicked() {
		p.window.Update(func() { p.setReaderEnabled(!enabled) })
	}
}
