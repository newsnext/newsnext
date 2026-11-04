package main

import (
	"context"
	"errors"

	"github.com/egoist/mygo"
)

// DesktopRadarRequest carries a scoped session to the owned main page.
type DesktopRadarRequest struct {
	Revision   uint64      `json:"revision"`
	Connection *Connection `json:"connection"`
}

var DesktopRadarRequested = mygo.NewEvent[DesktopRadarRequest]("desktopRadarRequested")

func (a *desktopApp) openRadar(connection Connection) error {
	if a.quitting || a.backendState != "ready" || connection.Backend != a.connection.Backend || connection.Token == "" || connection.Token == a.connection.Token {
		return errors.New("Radar connection is unavailable")
	}
	a.radar.Revision++
	a.radar.Connection = &connection
	a.showWindow()
	a.emitRadarRequest()
	return nil
}

func (a *desktopApp) emitRadarRequest() {
	if a.radar.Connection != nil && a.window != nil && a.state == "ready" && !a.quitting {
		_ = DesktopRadarRequested.Emit(a.window, a.radar)
	}
}

func (d *Desktop) ownsRadarPage(ctx context.Context) bool {
	page := mygo.CallerPage(ctx)
	return ctx.Err() == nil && !d.app.quitting && page != nil && d.app.window != nil && page == d.app.window.Page()
}

func (d *Desktop) GetRadar(ctx context.Context) (DesktopRadarRequest, error) {
	var request DesktopRadarRequest
	var err error
	appMain(func() {
		if !d.ownsRadarPage(ctx) {
			err = errors.New("Radar requires the owned application page")
			return
		}
		request = d.app.radar
	})
	return request, err
}

func (d *Desktop) AcknowledgeRadar(ctx context.Context, revision uint64) error {
	var err error
	appMain(func() {
		if !d.ownsRadarPage(ctx) {
			err = errors.New("Radar requires the owned application page")
			return
		}
		if d.app.radar.Revision == revision {
			d.app.radar.Connection = nil
		}
	})
	return err
}
