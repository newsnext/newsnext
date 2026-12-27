package app

import (
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

var settingsControlTransition = ui.Animation{Duration: 150 * time.Millisecond, Ease: ui.EaseInOut}
var settingsSelectionTransition = ui.SpringOptions{Duration: 280 * time.Millisecond}

func settingsSelectionCoverage(start, size, selectionStart, selectionSize float32) float32 {
	return max(0, min(start+size, selectionStart+selectionSize)-max(start, selectionStart)) / size
}

func settingsLabel[V ui.StringValue](text V) ui.Element {
	return ui.Text(text).Style(s.FontSize(settingsTextSize(13)), s.FontWeight(400), s.TextColor(settingsInk(settingsInkTextBody)))
}

func settingsRowBase() ui.Element {
	return ui.Row().Style(s.Width(s.Fill), s.MinHeight(settingsRowHeight), s.Padding(settingsRowInset), s.Gap(uiInsetPanel))
}

func settingsButtonRow() ui.Element {
	return ui.ButtonBase().Style(s.AlignSelf(s.Stretch), s.Height(settingsRowHeight-2*uiSpacing), s.Margin(uiSpacing),
		s.Padding(0, settingsRowInset-uiSpacing), s.Gap(uiInsetPanel), s.Radius(settingsGroupRadius-uiSpacing), settingsControlFill(false))
}

var settingsLinkIcon = settingsIcon(`<path d="M6 18 18 6M7 6h11v11"/>`)

func settingsLink(label, url string, filled bool) ui.Element {
	c := ui.Current()
	link := ui.ButtonBase().FocusRing(false).Label(label).
		Style(s.Height(settingsControlHeight), s.Radius(settingsControlRadius), s.Padding(0, settingsControlInset), s.Gap(uiSpacing)).
		OnClick(func() { c.OpenURL(url) })
	settingsButtonSurface(link, filled).Children(func() {
		ui.Text(label).Style(s.FontSize(settingsTextSize(12)), s.FontWeight(500), s.SingleLine(true))
		ui.Icon(settingsLinkIcon).Style(s.Width(14), s.Height(14))
	})
	return link
}

// The reflection follows the upper curve and fades before reaching the sides.
func settingsGlassRim(p *ui.Painter, r ui.Rect, radius, alpha float32) {
	if !p.Theme().Dark {
		alpha = min(1, alpha*8)
	}
	reflection := s.RGBA(255, 255, 255, alpha)
	radius = max(0, min(radius, r.W/2, r.H/2)-.5)
	left, right, top := r.X+.5, r.X+r.W-.5, r.Y+.5
	var edge ui.Path
	edge.MoveTo(left, top+radius).
		CubeTo(left, top+radius*.45, left+radius*.45, top, left+radius, top).
		LineTo(right-radius, top).
		CubeTo(right-radius*.45, top, right, top+radius*.45, right, top+radius)
	p.StrokePathGradient(&edge, .75, ui.LinearGradient{Angle: 90, Stops: []ui.GradientStop{
		{Color: s.Transparent, At: 0},
		{Color: reflection, At: .5},
		{Color: s.Transparent, At: 1},
	}})
}

func settingsGlassFill(p *ui.Painter, r ui.Rect, radius float32) {
	if !p.Theme().Dark {
		p.Shadow(r, radius, 0, r.H*.025, r.H*.1, 0, settingsInkForTheme(p.Theme(), .055))
		p.Fill(r, s.RGBA(255, 255, 255, .55), radius)
	}
}

func settingsGlassSurface(p *ui.Painter, r ui.Rect, radius, alpha float32) {
	settingsGlassFill(p, r, radius)
	p.Border(r, settingsInkForTheme(p.Theme(), settingsInkEdge), 1, radius)
	settingsGlassRim(p, r, radius, alpha)
}

func settingsSelectionSurface(p *ui.Painter, r ui.Rect, radius float32) {
	p.Shadow(r, radius, 0, 1, 3, 0, s.RGBA(0, 0, 0, .1))
	p.Fill(r, p.Theme().Accent, radius)
	p.FillGradient(r, ui.LinearGradient{
		Angle: 180, End: .25,
		From: s.RGBA(255, 255, 255, .1), To: s.Transparent,
	}, radius)
	settingsGlassRim(p, r, radius, .08)
}

func settingsControlFocus(p *ui.Painter, r ui.Rect, radius float32) {
	p.Border(ui.Rect{X: r.X + 1, Y: r.Y + 1, W: r.W - 2, H: r.H - 2}, p.Theme().Focus, 1, max(0, radius-1))
}

func settingsControlFill(filled bool) s.Attr {
	c := ui.Current()
	return s.Of(s.Dynamic(func() s.Attr {
		theme := c.Theme()
		fill := s.Transparent
		if filled {
			fill = settingsInkForTheme(theme, settingsInkControl)
		}
		hover := s.Background(settingsInkForTheme(theme, settingsInkHover))
		return s.Of(s.Background(fill), s.Hover(hover), s.FocusVisible(hover),
			s.Pressed(s.Background(settingsInkForTheme(theme, settingsInkPressed))))
	}), ui.Animate(&ui.Transition{Animation: settingsControlTransition, Colors: true}))
}

func settingsButtonSurface(button ui.Element, filled bool) ui.Element {
	c := ui.Current()
	ink := settingsInkTextMuted
	if filled {
		ink = settingsInkTextBody
	}
	return button.Style(settingsControlFill(filled), s.Dynamic(func() s.Attr {
		theme := c.Theme()
		hover := s.TextColor(settingsInkForTheme(theme, 1))
		return s.Of(s.TextColor(settingsInkForTheme(theme, ink)), s.Hover(hover), s.FocusVisible(hover))
	})).Draw(func(p *ui.Painter, r ui.Rect) {
		if filled {
			settingsGlassSurface(p, r, r.H/2, .09)
		}
	}).DrawOver(func(p *ui.Painter, r ui.Rect) {
		if button.FocusVisible() {
			settingsControlFocus(p, r, r.H/2)
		}
	})
}

func settingsHoverFill() s.Attr {
	c := ui.Current()
	return s.Dynamic(func() s.Attr { return s.Hover(s.Background(settingsInkForTheme(c.Theme(), settingsInkHover))) })
}

func settingsControlThumb(p *ui.Painter, r ui.Rect) {
	radius := r.H / 2
	p.Shadow(r, radius, 0, 1, 3, 0, s.RGBA(0, 0, 0, .18))
	p.Fill(r, s.RGBA(255, 255, 255, .96), radius)
	settingsGlassRim(p, r, radius, .09)
}

func settingsSliderSurface(slider ui.Element, draft *ui.Signal[float64]) {
	slider.FocusRing(false).Draw(func(p *ui.Painter, r ui.Rect) {
		fraction := float32(max(0, min(1, (draft.Peek()-12)/12)))
		track := ui.Rect{X: r.X + 8, Y: r.Y + r.H/2 - 2.24, W: max(0, r.W-16), H: 4.48}
		p.Fill(track, settingsInkForTheme(p.Theme(), settingsInkTrack), 2.24)
		progress := track
		progress.W *= fraction
		p.Fill(progress, p.Theme().Accent, 2.24)
		settingsControlThumb(p, ui.Rect{X: track.X + progress.W - 8, Y: track.Y + track.H/2 - 8, W: 16, H: 16})
		if slider.FocusVisible() {
			settingsControlFocus(p, r, r.H/2)
		}
	})
	ui.Effect(func() { draft.Get(); slider.Repaint() })
}

func settingsSegments(key string, values, labels []string, selected func() string, change func(string)) {
	c := ui.Current()
	type segment struct{ x, width float32 }
	buttons := make([]*ui.Memo[segment], len(values))
	for i := range values {
		buttons[i] = ui.NewMemo(func() segment {
			theme := c.Theme()
			st := s.Of(s.Font(theme.Font), s.FontSize(theme.Rem(12/settingsBaseFontSize)), s.FontWeight(500))
			var x float32
			for _, label := range labels[:i] {
				x += max(settingsControlHeight, ui.ShapeText(label, st, 0).Width+2*settingsControlInset)
			}
			return segment{x, max(settingsControlHeight, ui.ShapeText(labels[i], st, 0).Width+2*settingsControlInset)}
		})
	}
	active := ui.NewMemo(func() segment {
		for i, value := range values {
			if selected() == value {
				return buttons[i].Get()
			}
		}
		return segment{}
	})
	x := ui.Spring(func() float32 { return active.Get().x }, settingsSelectionTransition)
	width := ui.Spring(func() float32 { return active.Get().width }, settingsSelectionTransition)
	group := ui.Row().Key(key).Style(s.Padding(uiInsetPopup), s.Radius(settingsSegmentsRadius), s.Background(settingsInk(settingsInkControl))).Role(ui.RoleRadioGroup)
	group.Children(func() {
		for i, value := range values {
			ink := func() s.Color {
				button := buttons[i].Get()
				coverage := settingsSelectionCoverage(button.x, button.width, x.Get(), width.Get())
				theme := c.Theme()
				return settingsInkForTheme(theme, settingsInkTextMuted).Mix(theme.AccentText, coverage)
			}
			b := ui.Button(labels[i]).Style(s.Width(func() float32 { return buttons[i].Get().width }), s.Height(settingsSegmentHeight), s.Padding(0, settingsControlInset),
				s.FontSize(settingsTextSize(12)), s.FontWeight(500), s.Radius(settingsSegmentRadius), s.BorderWidth(0), s.Background(s.Transparent), s.TextColor(ink)).
				FocusRing(false).Role(ui.RoleRadio).Checked(func() bool { return selected() == value }).Label(labels[i])
			b.DrawOver(func(p *ui.Painter, r ui.Rect) {
				if b.FocusVisible() {
					settingsControlFocus(p, r, r.H/2)
				}
			}).OnClick(func() {
				if ui.Untrack(selected) != value {
					change(value)
				}
			})
		}
	})
	group.Draw(func(p *ui.Painter, r ui.Rect) {
		settingsGlassSurface(p, r, settingsSegmentsRadius, .045)
		if w := width.Peek(); w > 0 {
			selection := ui.Rect{X: r.X + uiInsetPopup + x.Peek(), Y: r.Y + uiInsetPopup, W: w, H: settingsSegmentHeight}
			settingsSelectionSurface(p, selection, settingsSegmentRadius)
		}
	})
	ui.Effect(func() { x.Get(); width.Get(); group.Repaint() })
}

func settingsToggle(key, description string, value, disabled func() bool, change func(bool)) {
	settingsRow(key, description, func() {
		c := ui.Current()
		b := ui.ButtonBase().Style(s.Width(40), s.Height(28), s.NoShrink(true), s.Background(s.Transparent), s.BorderWidth(0), s.Radius(14)).
			FocusRing(false).Role(ui.RoleSwitch).Label(settingsText(key)).Checked(value)
		if disabled != nil {
			b.Disabled(disabled)
		}
		x := ui.Spring(func() float32 {
			if value() {
				return 1
			}
			return 0
		}, ui.SpringOptions{Duration: 280 * time.Millisecond, Bounce: .15})
		fill := ui.AnimateColorTo(func() s.Color {
			theme := c.Theme()
			if value() {
				return theme.Accent.Alpha(.85)
			}
			return settingsInkForTheme(theme, settingsInkHover)
		}, settingsControlTransition)
		b.Draw(func(p *ui.Painter, r ui.Rect) {
			track := ui.Rect{X: r.X + (r.W-32)/2, Y: r.Y + (r.H-18)/2, W: 32, H: 18}
			p.Fill(track, fill.Peek(), 9)
			settingsGlassRim(p, track, 9, .06)
			settingsControlThumb(p, ui.Rect{X: track.X + 2 + 14*x.Peek(), Y: track.Y + 2, W: 14, H: 14})
			if b.FocusVisible() {
				settingsControlFocus(p, r, 14)
			}
		}).OnClick(func() { change(!ui.Untrack(value)) })
		ui.Effect(func() { x.Get(); fill.Get(); b.Repaint() })
	})
}

func settingsField(key string, value *ui.Signal[string]) *ui.TextInputElement {
	field := ui.TextInputBase(value)
	field.Key(key).Style(s.Height(28), s.Padding(uiSpacing, settingsControlInset), s.Radius(14), s.BorderWidth(0), s.FontSize(settingsTextSize(13)),
		s.TextColor(settingsInk(settingsInkTextBody)), settingsControlFill(true)).FocusRing(false).Label(settingsText(key)).
		DrawOver(func(p *ui.Painter, r ui.Rect) {
			// TextInputBase owns Draw for the text, selection and caret.
			settingsGlassRim(p, r, 14, .09)
			if field.Focused() {
				settingsControlFocus(p, r, 14)
			}
		})
	return field
}
