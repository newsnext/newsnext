package app

import (
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

const settingsDemoHeight = 68

func settingsScrollDemo(key string) {
	var start time.Time
	ui.Box().Style(s.Width(s.Fill), s.Height(settingsDemoHeight), s.NoShrink(true)).Draw(func(p *ui.Painter, r ui.Rect) {
		if start.IsZero() {
			start = p.Now()
		}
		elapsed := float32(p.Now().Sub(start).Seconds())
		if p.ReduceMotion() {
			elapsed = 3
		} else if elapsed < 1 || (key == "rememberBoardScrollPosition" && elapsed < 2.55) {
			p.AnimationFrame()
		}
		step := func(delay float32) float32 {
			t := min(1, max(0, (elapsed-delay)/.55))
			return t * t * (3 - 2*t)
		}
		p.Fill(r, settingsInkForTheme(p.Theme(), settingsInkControl), 8)
		p.Clip(r, 8, func() {
			if key == "timelineScrollAnchoring" {
				drawTimelineDemo(p, r, step(.45))
				return
			}
			// Scroll to a card, switch boards and return to the same viewport.
			offset := (step(.95) - step(2)) * r.W
			drawBoardDemo(p, r, r.X-offset, 32*step(.15), true)
			drawBoardDemo(p, r, r.X-offset+r.W, 0, false)
		})
	})
}

func drawBoardDemo(p *ui.Painter, r ui.Rect, x, scroll float32, primary bool) {
	w := (r.W - 32) / 3
	for i := range 9 {
		card := ui.Rect{X: x + 10 + float32(i%3)*(w+6), Y: r.Y + 6 + float32(i/3)*32 - scroll, W: w, H: 26}
		color := previewSources[i%4]
		if !primary {
			color = previewSources[3]
		}
		previewCard(p, card, color, p.Theme().Dark)
		if primary && i == 4 {
			p.Border(card, p.Theme().Accent, 2, 4)
		}
	}
	p.Fill(ui.Rect{X: x + r.W - 5, Y: r.Y + 4 + scroll*.8, W: 2, H: 28}, settingsInkForTheme(p.Theme(), settingsInkTextFaint), 1)
}

func drawTimelineDemo(p *ui.Painter, r ui.Rect, progress float32) {
	for i := range 4 {
		row := ui.Rect{X: r.X + 16, Y: r.Y + 5 + float32(i)*15, W: r.W - 32, H: 13}
		if i == 0 {
			row.Y -= 20 * (1 - progress)
		}
		if i == 2 {
			p.Fill(row, p.Theme().Accent.Alpha(settingsInkPressed), 4)
		}
		color := settingsInkForTheme(p.Theme(), settingsInkTextFaint)
		if i == 0 {
			color = previewSources[1]
		} else if i == 2 {
			color = p.Theme().Accent
		}
		p.Fill(ui.Rect{X: row.X + 6, Y: row.Y + 4, W: 5, H: 5}, color, 3)
		p.Fill(ui.Rect{X: row.X + 18, Y: row.Y + 5, W: row.W * []float32{.55, .72, .62, .48}[i], H: 3}, color, 2)
	}
}
