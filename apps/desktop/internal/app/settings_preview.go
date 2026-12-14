package app

import (
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

type settingsPreview struct {
	value, label string
	gap          float32 // Quarter-scale Now Layer gutters. Theme previews use the header instead.
}

func settingsPreviewRow(key, description string, options []settingsPreview, selected func() string, change func(string)) {
	title := settingsText(key)
	ui.Column().Key(key).Style(s.Width(s.Fill), s.Padding(8, 12), s.Gap(4)).Children(func() {
		ui.Row().Children(func() {
			settingsLabel(title)
			settingsHelp(func() string { return settingsText(description) })
		})
		ui.Row().Style(s.Width(s.Fill), s.Gap(8)).Role(ui.RoleRadioGroup).Label(title).Children(func() {
			for _, option := range options {
				label := settingsText(option.label)
				active := func() bool { return selected() == option.value }
				button := ui.ButtonBase().Style(s.Width(0), s.Grow(1), s.Direction(s.Vertical), s.Gap(4), s.Radius(10)).
					Role(ui.RoleRadio).Checked(active).Label(label).OnClick(func() {
					if !ui.Untrack(active) {
						change(option.value)
					}
				})
				button.Children(func() {
					preview := ui.Box().Style(s.Width(s.Fill), s.Height(70))
					preview.Draw(func(p *ui.Painter, r ui.Rect) {
						frame := ui.Rect{X: r.X + 4, Y: r.Y + 4, W: r.W - 8, H: r.H - 8}
						option.draw(p, frame)
						p.Border(frame, settingsInkForTheme(p.Theme(), settingsInkEdge), 1, 7)
						if ui.Untrack(active) {
							p.Border(r, p.Theme().Accent, 2, 11)
						}
					})
					ui.Effect(func() { active(); preview.Repaint() })
					ui.Text(label).Style(s.FontSize(settingsTextSize(12)), s.SingleLine(true), s.TextColor(settingsInk(settingsInkTextBody)))
				})
			}
		})
	})
}

var previewSources = [...]s.Color{s.Hex(appIcon("blue").Hex), s.Hex(appIcon("teal").Hex), s.Hex(appIcon("red").Hex), s.Hex(appIcon("indigo").Hex)}

func (option settingsPreview) draw(p *ui.Painter, r ui.Rect) {
	if option.gap > 0 {
		p.Fill(r, settingsInkForTheme(p.Theme(), settingsInkControl), 7)
		w := min(52, (r.W-34)/2)
		for i, color := range previewSources {
			x := r.X + r.W/2 - option.gap/2 - w + float32(i%2)*(w+option.gap)
			y := r.Y + r.H/2 - option.gap/2 - 18 + float32(i/2)*(18+option.gap)
			previewCard(p, ui.Rect{X: x, Y: y, W: w, H: 18}, color, p.Theme().Dark)
		}
		return
	}
	p.Clip(r, 7, func() {
		for i, color := range previewSources[:2] {
			dark := option.value == "dark" || option.value == "system" && i == 1
			bg := s.Hex("#e2e8ef")
			if dark {
				bg = s.Hex("#14171b")
			}
			half := ui.Rect{X: r.X + float32(i)*r.W/2, Y: r.Y, W: r.W / 2, H: r.H}
			p.Fill(half, bg, 0)
			previewCard(p, ui.Rect{X: half.X + 8 - float32(i)*5, Y: r.Y + 20, W: half.W - 11, H: 48}, color, dark)
		}
		p.Fill(ui.Rect{X: r.X + r.W/2 - 16, Y: r.Y + 6, W: 32, H: 8}, s.Hex("#080a0e"), 4)
		p.Fill(ui.Rect{X: r.X + r.W/2 - 10, Y: r.Y + 9, W: 20, H: 2}, s.RGBA(255, 255, 255, settingsInkTextMuted), 1)
	})
}

func previewCard(p *ui.Painter, r ui.Rect, color s.Color, dark bool) {
	paper, ink := s.Hex("#ffffff"), s.Hex("#18242b")
	if dark {
		paper, ink = s.Hex("#39414b"), paper
	}
	p.Fill(r, paper, 4)
	p.Fill(ui.Rect{X: r.X + 6, Y: r.Y + 6, W: 6, H: 6}, color, 3)
	p.Fill(ui.Rect{X: r.X + 16, Y: r.Y + 8, W: r.W * .38, H: 2}, ink.Alpha(settingsInkTextMuted), 1)
	if r.H > 18 {
		for i, length := range []float32{1, .72, .88} {
			y := 19 + float32(i)*8
			if y+2 > r.H {
				break
			}
			p.Fill(ui.Rect{X: r.X + 6, Y: r.Y + y, W: (r.W - 12) * length, H: 2}, ink.Alpha(settingsInkTrack), 1)
		}
	}
}
