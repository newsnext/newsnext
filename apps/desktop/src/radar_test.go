package main

import (
	"context"
	"testing"

	"newsnext/desktop/src/internal/protocol"
)

func TestRadarRejectsMainSessionAndStaleBackendBeforeOpeningDialog(t *testing.T) {
	a := &desktopApp{backendState: "ready", connection: protocol.Connection{Backend: "http://127.0.0.1:7332", Token: "main-session"}}
	for _, connection := range []Connection{
		{Backend: a.connection.Backend, Token: a.connection.Token},
		{Backend: "http://127.0.0.1:9999", Token: "radar-session"},
		{Backend: a.connection.Backend},
	} {
		if err := a.openRadar(connection); err == nil {
			t.Fatal("accepted invalid connection")
		}
	}
	a.backendState = "failed"
	if err := a.openRadar(Connection{Backend: a.connection.Backend, Token: "radar-session"}); err == nil {
		t.Fatal("opened with unavailable backend")
	}
}

func TestRadarRequestIsPrivateToTheOwnedMainPage(t *testing.T) {
	a := &desktopApp{radar: DesktopRadarRequest{Revision: 7, Connection: &Connection{Backend: "http://127.0.0.1:7332", Token: "radar-session"}}}
	desktop := &Desktop{a}
	if request, err := desktop.GetRadar(context.Background()); err == nil || request.Connection != nil {
		t.Fatal("unowned caller obtained the Radar session")
	}
	if err := desktop.AcknowledgeRadar(context.Background(), 7); err == nil || a.radar.Connection == nil {
		t.Fatal("unowned caller cleared a Radar request")
	}
}
