package app

import (
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

type settingsPreview struct {
	value, label string
	gap          float32 // Quarter-scale Board gutters. Zero indicates a theme preview.
}

const settingsPreviewRadius = settingsGroupRadius - uiInsetPopup

func settingsChoiceButton(label string, selected func() bool, choose func()) ui.Element {
	return ui.ButtonBase().Role(ui.RoleRadio).Checked(selected).Label(label).OnClick(func() {
		if !ui.Untrack(selected) {
			choose()
		}
	})
}

func settingsPreviewRow(key, description string, options []settingsPreview, selected func() string, change func(string)) {
	c := ui.Current()
	title := settingsText(key)
	labelStyle := s.Dynamic(func() s.Attr {
		theme := c.Theme()
		return s.Of(s.TextColor(settingsInkForTheme(theme, settingsInkTextMuted)),
			s.Hover(s.TextColor(settingsInkForTheme(theme, settingsInkTextBody))),
			s.Checked(s.FontWeight(600), s.TextColor(settingsInkForTheme(theme, settingsInkTextPrimary))))
	})
	ui.Column().Key(key).Style(s.Width(s.Fill)).Children(func() {
		settingsHeadingWithHelp(key, description)
		ui.Row().Style(s.Width(s.Fill), s.Gap(settingsRowInset)).Role(ui.RoleRadioGroup).Label(title).Children(func() {
			for _, option := range options {
				label := settingsText(option.label)
				active := func() bool { return selected() == option.value }
				button := settingsChoiceButton(label, active, func() { change(option.value) }).
					Style(s.Width(0), s.Grow(1), s.Direction(s.Vertical), s.Gap(uiSpacing), labelStyle).FocusRing(false)
				button.Children(func() {
					preview := ui.Box().Style(s.Width(s.Fill), s.Radius(settingsGroupRadius), settingsHoverFill())
					if option.gap == 0 {
						preview.Style(s.AspectRatio(1.55), s.MinHeight(88), s.MaxHeight(136))
					} else {
						preview.Style(s.AspectRatio(1.9), s.MinHeight(76), s.MaxHeight(116))
					}
					preview.Draw(func(p *ui.Painter, r ui.Rect) {
						if ui.Untrack(active) {
							settingsChoiceFrame(p, r, settingsGroupRadius)
						}
						option.draw(p, r)
						if button.FocusVisible() {
							p.FocusRing(r, settingsGroupRadius)
						}
					})
					ui.Effect(func() { active(); button.FocusVisible(); preview.Repaint() })
					ui.Text(label).Style(s.FontSize(settingsTextSize(12)), s.SingleLine(true))
				})
			}
		})
	})
}

func settingsChoiceFrame(p *ui.Painter, bounds ui.Rect, radius float32) {
	theme := p.Theme()
	fill := theme.Background
	if theme.Dark {
		fill = fill.Mix(theme.Text, settingsInkTrack)
	}
	p.Shadow(bounds, radius, 0, 2, 6, 0, s.RGBA(0, 0, 0, .085))
	p.Fill(bounds, fill, radius)
	p.Border(bounds, settingsInkForTheme(theme, settingsInkTrack), 1, radius)
	settingsGlassRim(p, bounds, radius, .08)
}

func (option settingsPreview) draw(p *ui.Painter, bounds ui.Rect) {
	r := ui.Rect{X: bounds.X + uiInsetPopup, Y: bounds.Y + uiInsetPopup, W: bounds.W - 2*uiInsetPopup, H: bounds.H - 2*uiInsetPopup}
	p.Clip(r, settingsPreviewRadius, func() {
		switch {
		case option.gap > 0:
			drawLayoutPreview(p, r, option.gap)
		case option.value == "system":
			half := r
			half.W /= 2
			p.Clip(half, 0, func() { drawThemePreview(p, r, false) })
			half.X += half.W
			p.Clip(half, 0, func() { drawThemePreview(p, r, true) })
		default:
			drawThemePreview(p, r, option.value == "dark")
		}
	})
	p.Border(r, settingsInkForTheme(p.Theme(), settingsInkEdge), 1, settingsPreviewRadius)
}

func previewPaper(dark bool) s.Color {
	if dark {
		return s.Hex("#1c1d21")
	}
	return s.Hex("#ffffff")
}

// Draw the same feed on both halves of the system preview.
func drawThemePreview(p *ui.Painter, r ui.Rect, dark bool) {
	paper, ink, accent := previewPaper(dark), s.Hex("#26262c"), folderTints[0].lightMark
	if dark {
		ink, accent = s.Hex("#fafafa"), folderTints[0].darkMark
	}
	k := r.H / 96
	p.Fill(r, paper, 0)
	p.Fill(ui.Rect{X: r.X, Y: r.Y, W: r.W, H: 20 * k}, ink.Alpha(settingsInkControl), 0)
	bar := func(x, y, w, h float32, color s.Color) {
		p.Fill(ui.Rect{X: x, Y: r.Y + y*k, W: w, H: h * k}, color, h*k/2)
	}
	for i := range 3 {
		bar(r.X+float32(8+7*i)*k, 8, 4*k, 4, ink.Alpha(settingsInkTrack))
	}
	bar(r.X+r.W/2-18*k, 5, 36*k, 10, s.Hex("#101014"))
	bar(r.X+r.W/2-8*k, 9, 16*k, 2, s.RGBA(255, 255, 255, .7))
	x, w := r.X+12*k, r.W-24*k
	bar(x, 30, 10*k, 10, accent.Alpha(.8))
	bar(x+16*k, 32, w*.44, 6, ink.Alpha(settingsInkTextSecondary))
	for i, width := range [...]float32{.96, .73, .85} {
		y := float32(50 + 13*i)
		bar(x+3*k, y, 4*k, 4, accent.Alpha(.5))
		bar(x+16*k, y, (w-16*k)*width, 4, ink.Alpha(.28))
	}
}

func drawLayoutPreview(p *ui.Painter, r ui.Rect, gap float32) {
	dark := p.Theme().Dark
	paper := previewPaper(dark)
	p.Fill(r, paper, 0)
	// Size all three grids for the widest gutters. Only the gap changes.
	const columns, rows, widest = 4, 2, uiGapComfortable / 4
	w := min((r.W-2*uiInsetPanel-(columns-1)*widest)/columns, (r.H-2*uiInsetPanel-widest)/(rows*1.25))
	h := w * 1.25
	left := r.X + (r.W-columns*w-(columns-1)*gap)/2
	top := r.Y + (r.H-(rows-1)*gap-rows*h)/2
	for i := range rows * columns {
		tile := ui.Rect{X: left + float32(i%columns)*(w+gap), Y: top + float32(i/columns)*(h+gap), W: w, H: h}
		drawFolderThumbnail(p, tile, i%columns, dark, paper)
	}
}

// BoardFolder uses theme-400 for the surface and theme-700/300 for the mark.
var folderTints = [...]struct{ surface, lightMark, darkMark s.Color }{
	{s.Hex("#51a2ff"), s.Hex("#1447e6"), s.Hex("#8ec5ff")},
	{s.Hex("#00d5be"), s.Hex("#00786f"), s.Hex("#46ecd5")},
	{s.Hex("#ff6467"), s.Hex("#c10007"), s.Hex("#ffa2a2")},
	{s.Hex("#7c86ff"), s.Hex("#432dd7"), s.Hex("#a3b3ff")},
}

// Scale the 32×40 geometry from board-folder.css as a unit.
func drawFolderThumbnail(p *ui.Painter, r ui.Rect, index int, dark bool, paper s.Color) {
	tint := folderTints[index]
	mark, ink, highlight := tint.lightMark, s.Hex("#404040"), float32(.45)
	if dark {
		mark, ink, highlight = tint.darkMark, s.Hex("#d4d4d4"), .14
	}
	k := r.W / 32
	p.FillGradient(r, ui.LinearGradient{Angle: 150, From: paper.Mix(tint.surface, .45), To: paper.Mix(tint.surface, .24)}, (uiRadiusShell-uiInsetReading)*k)
	p.FillGradient(r, ui.LinearGradient{Angle: 180, From: s.RGBA(255, 255, 255, highlight), To: s.Transparent, End: .05}, (uiRadiusShell-uiInsetReading)*k)
	p.Fill(ui.Rect{X: r.X + 6*k, Y: r.Y + 6*k, W: 7 * k, H: 7 * k}, mark, 3.5*k)
	line := ui.Rect{X: r.X + 6*k, Y: r.Y + 26*k, W: 20 * k, H: 2 * k}
	p.Fill(line, ink.Alpha(.36), k)
	line.Y += 5 * k
	p.Fill(line, ink.Alpha(.2), k)
}
