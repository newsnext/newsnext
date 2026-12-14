package app

import (
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	// Neutral ink levels are shared by every settings tab. Material opacity,
	// reflections, shadows and accent colors keep their own compositing values.
)

const (
	settingsInkGroup         float32 = .025
	settingsInkControl       float32 = .045
	settingsInkEdge          float32 = .06
	settingsInkHover         float32 = .085
	settingsInkPressed       float32 = .12
	settingsInkTrack         float32 = .18
	settingsInkTextFaint     float32 = .4
	settingsInkTextMuted     float32 = .58
	settingsInkTextSecondary float32 = .7
	settingsInkTextBody      float32 = .8
	settingsInkTextPrimary   float32 = .9
)

func settingsInk(alpha float32) func() s.Color {
	c := ui.Current()
	return func() s.Color { return settingsInkForTheme(c.Theme(), alpha) }
}

func settingsInkForTheme(t *ui.Theme, alpha float32) s.Color {
	if t.Dark {
		return s.RGBA(255, 255, 255, alpha)
	}
	return t.Text.Alpha(alpha)
}
