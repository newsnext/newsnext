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
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	"newsnext/desktop/internal/app/locales"
)

type peekReader struct {
	site     string
	state    *ui.Signal[peekReaderState]
	script   string
	sequence uint64
	cancel   context.CancelFunc
}

type peekReaderState struct{ ready, busy, unavailable, enabled bool }

func (r *peekReader) stop() {
	r.sequence++
	r.state.Update(func(state peekReaderState) peekReaderState { state.busy = false; return state })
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
	p.reader.site = readerSite(p.address.Peek())
	p.reader.state.Set(peekReaderState{enabled: p.app.readerSites[p.reader.site]})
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
	enabled := p.app.readerSites[r.site]
	r.state.Update(func(state peekReaderState) peekReaderState {
		state.enabled = enabled
		state.unavailable = false
		return state
	})
	if enabled && r.script == "" {
		script, err := os.ReadFile(filepath.Join(p.app.resources, "app", "peek-reader.js"))
		if err != nil {
			log.Printf("Peek reader: %v", err)
			r.state.Update(func(state peekReaderState) peekReaderState { state.unavailable = true; return state })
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
	}{enabled, mygo.Theme.IsDark(), prefs.ReduceMotion, prefs.TextScale, locales.PeekReader(), p.view.Peek().Page().URL(), r.sequence})
	// Eval calls can reach the page after a newer request or a navigation.
	code := "const request = " + string(options) + `;
if (location.href !== request.url || (window.__newsnextReaderRequest ?? -1) > request.sequence) return false;
window.__newsnextReaderRequest = request.sequence;
if (!window.__newsnextReader) {
  if (!request.enabled) return false;
` + r.script + "\n}\nreturn await window.__newsnextReader(request);"
	ctx, cancel := context.WithTimeout(p.app.ctx, 10*time.Second)
	r.cancel = cancel
	r.state.Update(func(state peekReaderState) peekReaderState { state.busy = true; return state })
	sequence := r.sequence
	go func() {
		defer cancel()
		var result any
		err := ctx.Err()
		if err == nil {
			result, err = p.view.Peek().Page().EvalContext(ctx, code)
		}
		mygo.RunOnMain(func() {
			if p.presence.Peek() != peekVisible || p.app.peek != p || r.sequence != sequence {
				return
			}
			r.cancel = nil
			active, _ := result.(bool)
			r.state.Update(func(state peekReaderState) peekReaderState {
				state.busy = false
				state.unavailable = state.enabled && !active
				return state
			})
			if err != nil {
				log.Printf("Peek reader: %v", err)
			}
		})
	}()
}

var peekReaderIcon = ui.MustParseSVG([]byte(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M5 5h14M5 10h14M5 15h14M5 20h8"/></svg>`))

func (p *peekBrowser) readerButton() {
	state := p.reader.state
	label := func() string {
		value := state.Get()
		status := locales.PeekReaderOff()
		if value.enabled {
			status = locales.PeekReaderAlways()
		}
		text := locales.PeekReader() + ": " + status
		if value.unavailable {
			text += "\n" + locales.PeekReaderUnavailable()
		}
		return text
	}
	peekButton(peekReaderIcon, label, func() bool { return state.Get().busy }).
		Style(s.Dynamic(func() s.Attr {
			if !state.Get().enabled {
				return s.Attr{}
			}
			return s.Of(s.TextColor(s.Palette.Text), s.Background(s.Palette.SurfaceHover),
				s.Hover(s.Background(s.Palette.SurfacePressed)))
		})).Disabled(func() bool { return !state.Get().ready || p.failure.Get() != "" }).
		OnClick(func() { p.setReaderEnabled(!state.Peek().enabled) })
}
