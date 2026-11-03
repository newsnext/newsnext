package main

import (
	"testing"

	"github.com/egoist/mygo"
	"newsnext/desktop/src/internal/protocol"
)

func TestRadarPlacementUsesRequestedDisplay(t *testing.T) {
	for _, test := range []struct {
		name          string
		area          mygo.Rectangle
		width, height int
		want          mygo.Rectangle
	}{
		{"primary", mygo.Rectangle{X: 0, Y: 25, Width: 1440, Height: 855}, 440, 640, mygo.Rectangle{X: 500, Y: 132, Width: 440, Height: 640}},
		{"left display", mygo.Rectangle{X: -1920, Y: -200, Width: 1920, Height: 1080}, 440, 640, mygo.Rectangle{X: -1180, Y: 20, Width: 440, Height: 640}},
		{"small work area", mygo.Rectangle{X: 1440, Y: 50, Width: 600, Height: 500}, 900, 700, mygo.Rectangle{X: 1456, Y: 66, Width: 568, Height: 468}},
	} {
		t.Run(test.name, func(t *testing.T) {
			if got := radarBounds(test.area, test.width, test.height); got != test.want {
				t.Fatalf("got %+v, want %+v", got, test.want)
			}
		})
	}
}

func TestRadarNavigationIsRestrictedToItsOwnDocument(t *testing.T) {
	base := "mygo://localhost/"
	for _, value := range []string{"mygo://localhost/radar.html?request=2", "mygo://localhost/radar.html"} {
		if !allowedRadarNavigation(value, base) {
			t.Errorf("rejected %s", value)
		}
	}
	for _, value := range []string{"mygo://localhost/", "mygo://localhost/index.html", "mygo://localhost/insights/test/index.html", "https://example.com/radar.html", "mygo://user@localhost/radar.html", "javascript:alert(1)"} {
		if allowedRadarNavigation(value, base) {
			t.Errorf("accepted %s", value)
		}
	}
	if !allowedRadarNavigation("http://127.0.0.1:3012/radar.html?request=1", "http://127.0.0.1:3012/") {
		t.Fatal("rejected development frontend")
	}
}

func TestRadarRejectsMainSessionAndStaleBackendBeforeOpeningWindow(t *testing.T) {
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
