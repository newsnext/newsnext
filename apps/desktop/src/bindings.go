package main

import (
	"context"
	"errors"
	"log"
	"net/url"
	"time"

	"github.com/egoist/mygo"
	"newsnext/desktop/src/internal/protocol"
)

// Desktop exposes native actions only. Business data uses the daemon's HTTP API.
type Desktop struct{ app *desktopApp }

type Connection struct {
	Backend string `json:"backend"`
	Token   string `json:"token"`
}

func (d *Desktop) Connect(ctx context.Context, document string) (Connection, error) {
	trusted := false
	var b *backend
	var ready <-chan struct{}
	mygo.RunOnMain(func() {
		page := mygo.CallerPage(ctx)
		trusted = page != nil && d.app.window != nil && page == d.app.window.Page()
		if d.app.backendState == "ready" || d.app.backendBusy() {
			b = d.app.backend
		}
		if d.app.backendBusy() {
			ready = d.app.ready
		}
	})
	if !trusted {
		return Connection{}, errors.New("desktop connection requires a trusted application page")
	}
	if b == nil {
		return Connection{}, errors.New("desktop backend is unavailable")
	}
	if ready != nil {
		select {
		case <-ready:
		case <-ctx.Done():
			return Connection{}, ctx.Err()
		case <-d.app.ctx.Done():
			return Connection{}, errDesktopClosing
		}
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	response, err := b.call(ctx, protocol.Message{Method: "connect"})
	if err != nil {
		return Connection{}, err
	}
	if response.Connection == nil {
		return Connection{}, errors.New("desktop connection is unavailable")
	}
	mygo.RunOnMain(func() {
		if d.app.backend != b || d.app.backendState != "ready" || !backendAlive(b) {
			err = errors.New("desktop backend changed during connection")
			return
		}
		if d.app.window == nil || mygo.CallerPage(ctx) != d.app.window.Page() {
			err = errors.New("desktop page changed during connection")
			return
		}
		if ctx.Err() != nil {
			err = ctx.Err()
			return
		}
		if d.app.document != document && d.app.settingsVisible {
			d.app.settingsRequested = true
			d.app.settingsVisible = false
		}
		d.app.document = document
		d.app.waitForRender()
	})
	if err != nil {
		return Connection{}, err
	}
	return Connection{Backend: response.Connection.Backend, Token: response.Connection.Token}, nil
}

func (d *Desktop) Rendered(ctx context.Context, document, failure string) {
	mygo.RunOnMain(func() {
		a := d.app
		if ctx.Err() != nil || mygo.CallerWindow(ctx) != a.window || document != a.document || a.state != "loading" {
			return
		}
		a.stopRenderTimer()
		if failure != "" {
			a.state = "failed"
			a.report(errors.New(failure))
			return
		}
		a.state = "ready"
		log.Printf("Desktop page ready in %s", time.Since(a.renderStartedAt))
		a.reveal()
		a.emitSettingsRequest()
		a.emitNavigationRequest()
		a.emitRadarRequest()
	})
}

// SetLocale mirrors the shared language preference; the native window adds no second setting.
func (d *Desktop) SetLocale(locale string) error {
	switch locale {
	case "", "en", "zh-CN", "zh-TW":
	default:
		return errors.New("unsupported app language")
	}
	mygo.RunOnMain(func() { mygo.App.SetLocale(locale) })
	return nil
}

// SetAppearance mirrors the shared theme preference for native surfaces.
func (d *Desktop) SetAppearance(ctx context.Context, mode string) error {
	switch mode {
	case "light", "dark", "system":
	default:
		return errors.New("unsupported app appearance")
	}
	var err error
	mygo.RunOnMain(func() {
		if ctx.Err() != nil || d.app.window == nil || mygo.CallerPage(ctx) != d.app.window.Page() {
			err = errors.New("appearance requires the application page")
			return
		}
		mygo.Theme.SetSource(mygo.ThemeSource(mode))
	})
	return err
}

func (d *Desktop) OpenSettings(tab string) error {
	if !validSettingsTab(tab) {
		return errors.New("unknown desktop settings tab")
	}
	settingsMain(func() { d.app.settingsTab = tab; d.app.showSettings() })
	return nil
}

func (d *Desktop) OpenExternal(value string) error {
	u, err := url.Parse(value)
	if err != nil || u.Host == "" && u.Scheme != "mailto" {
		return errors.New("invalid external URL")
	}
	switch u.Scheme {
	case "https", "http", "mailto":
		return mygo.Shell.OpenExternal(value)
	}
	return errors.New("unsupported external URL")
}
