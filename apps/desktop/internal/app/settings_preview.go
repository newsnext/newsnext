package app

import (
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

type settingsPreview struct {
	value, label string
	gap          float32 // Quarter-scale Board gutters. Zero indicates a theme preview.
}

func settingsPreviewRow(key, description string, options []settingsPreview, selected func() string, change func(string)) {
	title := settingsText(key)
	ui.Column().Key(key).Style(s.Width(s.Fill), s.Padding(settingsRowInset), s.Gap(uiSpacing)).Children(func() {
		ui.Row().Children(func() {
			settingsLabel(title)
			settingsHelp(func() string { return settingsText(description) })
		})
		ui.Row().Style(s.Width(s.Fill), s.Gap(uiInsetPanel)).Role(ui.RoleRadioGroup).Label(title).Children(func() {
			for _, option := range options {
				label := settingsText(option.label)
				active := func() bool { return selected() == option.value }
				button := ui.ButtonBase().Style(s.Width(0), s.Grow(1), s.Direction(s.Vertical), s.Gap(uiSpacing), s.Radius(uiRadiusPopup)).
					Role(ui.RoleRadio).Checked(active).Label(label).OnClick(func() {
					if !ui.Untrack(active) {
						change(option.value)
					}
				})
				button.Children(func() {
					preview := ui.Box().Style(s.Width(s.Fill), s.Height(70))
					preview.Draw(func(p *ui.Painter, r ui.Rect) {
						frame := ui.Rect{X: r.X + uiInsetPopup, Y: r.Y + uiInsetPopup, W: r.W - 2*uiInsetPopup, H: r.H - 2*uiInsetPopup}
						option.draw(p, frame)
						p.Border(frame, settingsInkForTheme(p.Theme(), settingsInkEdge), 1, uiRadiusPopup-uiInsetPopup)
						if ui.Untrack(active) {
							p.Border(r, p.Theme().Accent, 2, uiRadiusPopup)
						}
					})
					ui.Effect(func() { active(); preview.Repaint() })
					ui.Text(label).Style(s.FontSize(settingsTextSize(12)), s.SingleLine(true), s.TextColor(settingsInk(settingsInkTextBody)))
				})
			}
		})
	})
}

func (option settingsPreview) draw(p *ui.Painter, r ui.Rect) {
	p.Clip(r, uiRadiusPopup-uiInsetPopup, func() {
		if option.value == "system" {
			half := r
			half.W /= 2
			p.Clip(half, 0, func() { drawBoardPreview(p, r, false, 0) })
			half.X += half.W
			p.Clip(half, 0, func() { drawBoardPreview(p, r, true, 0) })
			return
		}
		dark := option.value == "dark" || option.gap > 0 && p.Theme().Dark
		drawBoardPreview(p, r, dark, option.gap)
	})
}

func drawBoardPreview(p *ui.Painter, r ui.Rect, dark bool, gap float32) {
	paper := s.Hex("#f7f7f7")
	if dark {
		paper = s.Hex("#171717")
	}
	p.FillGradient(r, ui.LinearGradient{Angle: 180, From: paper.Mix(p.Theme().Accent, .08), To: paper}, 0)

	// Keep the Board's 4:5 cards fixed across densities. Theme samples zoom
	// in on one row and include the centered island above it.
	const columns = 4
	rows, w := 2, float32(16)
	if gap == 0 {
		rows, w, gap = 1, min(32, (r.W-24)/columns), 4
		island := ui.Rect{X: r.X + r.W/2 - 16, Y: r.Y + 6, W: 32, H: 7}
		p.Shadow(island, 3.5, 0, 1, 2, 0, s.RGBA(0, 0, 0, .14))
		p.Fill(island, s.Hex("#111114"), 3.5)
		p.Fill(ui.Rect{X: island.X + 7, Y: island.Y + 3, W: 18, H: 1}, s.RGBA(255, 255, 255, .65), .5)
		r.Y += 12
		r.H -= 12
	}
	h := w * 1.25
	left := r.X + (r.W-columns*w-(columns-1)*gap)/2
	top := r.Y + (r.H-float32(rows-1)*gap-float32(rows)*h)/2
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
