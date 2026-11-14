package main

import (
	"time"

	"github.com/egoist/mygo/ui"
)

var settingsControlTransition = ui.Animation{Duration: 150 * time.Millisecond, Ease: ui.EaseInOut}
var settingsSelectionTransition = ui.Animation{Spring: ui.SpringOptions{Duration: 280 * time.Millisecond}}

func settingsSelectionCoverage(start, size, selectionStart, selectionSize float32) float32 {
	return max(0, min(start+size, selectionStart+selectionSize)-max(start, selectionStart)) / size
}

func settingsLabel(c *ui.Context, text string) ui.Element {
	return ui.Text(c, text).FontSize(settingsTextSize(c, 13)).FontWeight(400).TextColor(settingsInk(c, settingsInkTextBody))
}

// The reflection follows the upper curve and fades before reaching the sides.
func settingsGlassRim(p *ui.Painter, r ui.Rect, radius, alpha float32) {
	if !p.Theme().Dark {
		alpha = min(1, alpha*8)
	}
	reflection := ui.RGBA(255, 255, 255, alpha)
	radius = max(0, min(radius, r.W/2, r.H/2)-.5)
	left, right, top := r.X+.5, r.X+r.W-.5, r.Y+.5
	var edge ui.Path
	edge.MoveTo(left, top+radius).
		CubeTo(left, top+radius*.45, left+radius*.45, top, left+radius, top).
		LineTo(right-radius, top).
		CubeTo(right-radius*.45, top, right, top+radius*.45, right, top+radius)
	p.StrokePathGradient(&edge, .75, ui.LinearGradient{Angle: 90, Stops: []ui.GradientStop{
		{Color: ui.Transparent, At: 0},
		{Color: reflection, At: .5},
		{Color: ui.Transparent, At: 1},
	}})
}

func settingsGlassSurface(p *ui.Painter, r ui.Rect, radius, alpha float32) {
	if !p.Theme().Dark {
		p.Shadow(r, radius, 0, r.H*.025, r.H*.1, 0, settingsInkForTheme(p.Theme(), .055))
		p.Fill(r, ui.RGBA(255, 255, 255, .55), radius)
	}
	settingsGlassRim(p, r, radius, alpha)
}

func settingsControlFocus(p *ui.Painter, r ui.Rect, radius float32) {
	p.Stroke(ui.Rect{X: r.X + 1, Y: r.Y + 1, W: r.W - 2, H: r.H - 2}, p.Theme().Focus, max(0, radius-1), 1)
}

func settingsControlFill(c *ui.Context, control ui.Element, filled bool) ui.Color {
	background := settingsInk(c, 0)
	if filled {
		background = settingsInk(c, settingsInkControl)
	}
	if control.Hovered() || control.FocusVisible() {
		background = settingsInk(c, settingsInkHover)
	}
	if control.Pressed() {
		background = settingsInk(c, settingsInkPressed)
	}
	return control.AnimateColor("background", background, settingsControlTransition)
}

func settingsButtonSurface(c *ui.Context, button ui.Element, filled bool) ui.Element {
	background := settingsControlFill(c, button, filled)
	foreground := settingsInk(c, settingsInkTextMuted)
	if filled {
		foreground = settingsInk(c, settingsInkTextBody)
	}
	if button.Hovered() || button.FocusVisible() {
		foreground = settingsInk(c, 1)
	}
	foreground = button.AnimateColor("foreground", foreground, settingsControlTransition)
	return button.Background(background).TextColor(foreground).Draw(func(p *ui.Painter, r ui.Rect) {
		if filled {
			settingsGlassSurface(p, r, r.H/2, .09)
		}
	}).DrawOver(func(p *ui.Painter, r ui.Rect) {
		if button.FocusVisible() {
			settingsControlFocus(p, r, r.H/2)
		}
	})
}

func settingsControlThumb(p *ui.Painter, r ui.Rect) {
	radius := r.H / 2
	p.Shadow(r, radius, 0, 1, 3, 0, ui.RGBA(0, 0, 0, .18))
	p.Fill(r, ui.RGBA(255, 255, 255, .96), radius)
	settingsGlassRim(p, r, radius, .09)
}

func settingsSliderSurface(slider ui.Element, fraction float32) {
	slider.FocusRing(false).Draw(func(p *ui.Painter, r ui.Rect) {
		fraction = max(0, min(1, fraction))
		track := ui.Rect{X: r.X + 8, Y: r.Y + r.H/2 - 2.24, W: max(0, r.W-16), H: 4.48}
		p.Fill(track, settingsInkForTheme(p.Theme(), settingsInkTrack), 2.24)
		progress := track
		progress.W *= fraction
		p.Fill(progress, p.Theme().Accent, 2.24)
		thumb := ui.Rect{X: track.X + progress.W - 8, Y: r.Y + r.H/2 - 8, W: 16, H: 16}
		settingsControlThumb(p, thumb)
		if slider.FocusVisible() {
			settingsControlFocus(p, r, r.H/2)
		}
	})
}

func settingsCheckbox(c *ui.Context, key string, value *bool) {
	check := ui.CheckboxBase(c.Key(key), value).FillWidth().MinHeight(26).Gap(8).FocusRing(false).Label(settingsText(key))
	check.Children(func() {
		box := ui.Box(c).Size(16, 16).Shrink(0).Radius(5)
		fill := settingsInk(c, settingsInkEdge)
		if *value {
			fill = c.Theme().Accent.Alpha(.85)
		} else if check.Hovered() {
			fill = settingsInk(c, settingsInkHover)
		}
		fill = check.AnimateColor("fill", fill, settingsControlTransition)
		box.Background(fill).Draw(func(p *ui.Painter, r ui.Rect) {
			if *value {
				settingsGlassRim(p, r, 5, .09)
				var mark ui.Path
				mark.MoveTo(r.X+4, r.Y+8).LineTo(r.X+7, r.Y+11).LineTo(r.X+12, r.Y+5)
				p.StrokePath(&mark, 1.5, p.Theme().AccentText)
			} else {
				settingsGlassSurface(p, r, 5, .09)
			}
			if check.FocusVisible() {
				settingsControlFocus(p, r, 5)
			}
		})
		ui.Text(c, settingsText(key)).FontSize(settingsTextSize(c, 13)).TextColor(settingsInk(c, settingsInkTextPrimary))
	})
}
