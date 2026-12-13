package app

import (
	"fmt"
	"math"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	"newsnext/desktop/internal/app/locales"
)

var storageParts = []struct {
	label string
	color s.Color
	value func(storageUsage) int64
}{
	{"storageHistoryFile", s.Hex("#4285ea"), func(u storageUsage) int64 { return u.History }},
	{"storageCacheFile", s.Hex("#18ac91"), func(u storageUsage) int64 { return u.Cache }},
	{"storageWorkspace", s.Hex("#e59a43"), func(u storageUsage) int64 { return u.Workspace }},
	{"storageSidecars", s.Hex("#9176d6"), func(u storageUsage) int64 { return u.Sidecars }},
	{"storageFree", s.Hex("#97a4b2"), func(u storageUsage) int64 { return u.Free }},
}

func (u storageUsage) total() int64 {
	var total int64
	for _, part := range storageParts {
		total += part.value(u)
	}
	return total
}

func (st *storageSettings) ring(manage bool) {
	ring := ui.Column().Style(s.Width(140), s.Height(140), s.NoShrink(true), s.Align(s.Center), s.Justify(s.Center), s.Gap(3))
	label := "storageTotal"
	if manage {
		label = "storageSelectedCount"
	}
	ring.Children(func() {
		ui.Text(func() string {
			if manage {
				if st.preview.Get() == nil {
					return "—"
				}
				return fmt.Sprint(st.total())
			}
			if st.usage.Get().total() == 0 {
				return "—"
			}
			return storageSize(st.usage.Get().total())
		}).Style(s.FontSize(settingsTextSize(17)), s.FontWeight(600), s.TextColor(settingsInk(settingsInkTextPrimary)))
		settingsLabel(settingsText(label)).Style(s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextMuted)))
	})
	var weights []*ui.Animated
	var colors []s.Color
	add := func(color s.Color, ratio func() float32) {
		colors = append(colors, color)
		weights = append(weights, ui.Spring(ratio, settingsSelectionTransition))
	}
	if manage {
		for _, item := range st.items {
			add(item.color, func() float32 {
				if sum := st.total(); sum > 0 && item.selected.Get() {
					return float32(st.count(item.category)) / float32(sum)
				}
				return 0
			})
		}
	} else {
		for _, part := range storageParts {
			add(part.color, func() float32 {
				u := st.usage.Get()
				return float32(part.value(u)) / float32(max(1, u.total()))
			})
		}
	}
	ui.Effect(func() {
		for _, weight := range weights {
			weight.Get()
		}
		ring.Repaint()
	})
	ring.Draw(func(p *ui.Painter, r ui.Rect) {
		const circle = 2 * math.Pi
		cx, cy := r.X+r.W/2, r.Y+r.H/2
		radius := r.W/2 - 10
		var track ui.Path
		track.Circle(cx, cy, radius)
		p.StrokePath(&track, 18, settingsInkForTheme(p.Theme(), settingsInkEdge))
		start := -math.Pi / 2
		for i, weight := range weights {
			span := float64(max(0, min(1, weight.Peek()))) * circle
			if span == 0 {
				continue
			}
			gap := min(.016, span*.08)
			if span > circle-.001 {
				gap = 0
			}
			steps := int(math.Ceil(span * 24))
			var arc ui.Path
			for j := 0; j <= steps*2+1; j++ {
				index, edge := j, radius+9
				if j > steps {
					index, edge = steps*2+1-j, radius-9
				}
				angle := start + gap + (span-2*gap)*float64(index)/float64(steps)
				x, y := cx+edge*float32(math.Cos(angle)), cy+edge*float32(math.Sin(angle))
				if j == 0 {
					arc.MoveTo(x, y)
				} else {
					arc.LineTo(x, y)
				}
			}
			p.FillPath(arc.Close(), colors[i])
			start += span
		}
	})
}

func (st *storageSettings) itemRow(item storageItem) {
	check := ui.CheckboxBase(item.selected).Key(item.category).Label(settingsText(item.label)).Style(s.Width(s.Fill), s.Height(34), s.Gap(8)).FocusRing(false)
	check.Children(func() {
		box := ui.Box().Style(s.Width(16), s.Height(16), s.Radius(8), s.BorderWidth(1.5), s.BorderColor(item.color), s.Background(func() s.Color {
			if item.selected.Get() {
				return item.color
			}
			return s.Transparent
		}))
		box.Draw(func(p *ui.Painter, r ui.Rect) {
			if item.selected.Peek() {
				var mark ui.Path
				mark.MoveTo(r.X+4, r.Y+8).LineTo(r.X+7, r.Y+11).LineTo(r.X+12, r.Y+5)
				p.StrokePath(&mark, 1.6, s.Hex("#ffffff"))
			}
		})
		ui.Effect(func() { item.selected.Get(); box.Repaint() })
		settingsLabel(settingsText(item.label)).Style(s.Grow(1), s.SingleLine(true))
		settingsLabel(func() string {
			if st.preview.Get() == nil {
				return "—"
			}
			return locales.StorageRecords(fmt.Sprint(st.count(item.category)))
		}).Style(s.TextColor(settingsInk(settingsInkTextSecondary)))
	})
	check.DrawOver(func(p *ui.Painter, r ui.Rect) {
		if check.FocusVisible() {
			settingsControlFocus(p, r, 8)
		}
	})
}

func (st *storageSettings) chart(manage bool) {
	ui.Row().Style(s.Width(s.Fill), s.Align(s.Center), s.Gap(22)).Children(func() {
		st.ring(manage)
		ui.Column().Style(s.Grow(1), s.MinWidth(0)).Children(func() {
			if manage {
				for _, item := range st.items {
					st.itemRow(item)
				}
				return
			}
			for _, part := range storageParts {
				ui.Row().Style(s.Width(s.Fill), s.Height(28), s.Gap(8), s.Align(s.Center)).Children(func() {
					ui.Box().Style(s.Width(9), s.Height(9), s.Radius(5), s.Background(part.color))
					settingsLabel(settingsText(part.label)).Style(s.Grow(1))
					settingsLabel(func() string {
						u := st.usage.Get()
						if u.total() == 0 {
							return "—"
						}
						return storageSize(part.value(u))
					}).Style(s.TextColor(settingsInk(settingsInkTextSecondary)))
				})
			}
		})
	})
}
