package main

import (
	"context"
	"errors"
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
	mygo.RunOnMain(func() {
		page := mygo.CallerPage(ctx)
		trusted = page != nil && d.app.window != nil && page == d.app.window.Page()
	})
	if !trusted {
		return Connection{}, errors.New("desktop connection requires a trusted application page")
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	response, err := d.app.backend.call(ctx, protocol.Message{Method: "connect"})
	if err != nil {
		return Connection{}, err
	}
	if response.Connection == nil {
		return Connection{}, errors.New("desktop connection is unavailable")
	}
	mygo.RunOnMain(func() {
		if mygo.CallerWindow(ctx) == d.app.window && ctx.Err() == nil {
			if d.app.document != document && d.app.settingsVisible {
				d.app.settingsRequested = true
				d.app.settingsVisible = false
			}
			d.app.document = document
			d.app.waitForRender()
		}
	})
	return Connection{Backend: response.Connection.Backend, Token: response.Connection.Token}, nil
}

func (d *Desktop) Rendered(ctx context.Context, document, failure string) {
	mygo.RunOnMain(func() {
		a := d.app
		if ctx.Err() != nil || mygo.CallerWindow(ctx) != a.window || document != a.document || a.state != "loading" {
			return
		}
		if a.readyTimer != nil {
			a.readyTimer.Stop()
		}
		if failure != "" {
			a.state = "failed"
			a.report(errors.New(failure))
			return
		}
		a.state = "ready"
		a.reveal()
		a.emitSettingsRequest()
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
