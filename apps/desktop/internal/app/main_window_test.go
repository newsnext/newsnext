package app

import (
	"testing"

	"github.com/egoist/mygo"
)

func TestMainWindowPresentation(t *testing.T) {
	const target = "http://localhost:7332/board/main"
	opts := mainWindowOptions(target)
	if opts.Width != 1300 || opts.Height != 840 || opts.MinWidth != 720 || opts.MinHeight != 480 || opts.StateKey != "main" {
		t.Fatal("main window geometry or restoration key changed")
	}
	if opts.TitleBarStyle != mygo.TitleBarHiddenInset || opts.Frameless {
		t.Fatal("main window should hide the title bar without forcing frameless mode")
	}
	if !opts.Hidden || opts.URL != target || !opts.Page.SafariTabFocus {
		t.Fatal("main window should start hidden at the requested URL with keyboard focus")
	}
	if opts.Page.Untrusted || len(opts.Page.TrustedOrigins) != 0 || opts.Page.PreloadScript != "window.__NEWSNEXT_DESKTOP_HOST__ = true;" {
		t.Fatal("desktop drag region needs the host marker and default MyGo origin policy")
	}
}

func TestRadarPanelPresentation(t *testing.T) {
	opts := radarPanelOptions("http://localhost:7332/radar.html")
	if !opts.Panel || !opts.Hidden || !opts.Transparent || !opts.Frameless || opts.StateKey != "" || opts.Parent != nil {
		t.Fatal("Radar needs an independent, initially hidden launcher panel")
	}
	if len(opts.Page.TrustedOrigins) != 0 || opts.Page.PreloadScript != "window.__NEWSNEXT_RADAR_PANEL__ = true;" {
		t.Fatal("Radar must use the panel surface without additional trusted origins")
	}
	area := mygo.Rectangle{X: -1080, Y: -200, Width: 1080, Height: 1800}
	if got := radarPanelBounds(area); got != (mygo.Rectangle{X: -940, Y: 370, Width: 800, Height: 660}) {
		t.Fatalf("unexpected panel bounds: %+v", got)
	}
	small := mygo.Rectangle{X: 100, Y: 10, Width: 720, Height: 600}
	if radarPanelBounds(small) != small {
		t.Fatal("panel must fit the work area")
	}
}
