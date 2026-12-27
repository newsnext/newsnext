package app

import (
	"math"
	"strings"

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
	{"storageOther", s.Hex("#97a4b2"), func(u storageUsage) int64 { return u.Workspace + u.Sidecars + u.Free }},
}

func (u storageUsage) total() int64 {
	var total int64
	for _, part := range storageParts {
		total += part.value(u)
	}
	return total
}

func (st *storageSettings) bar() {
	ui.DynamicOn(st.usage.Get, func(u storageUsage) {
		ui.Row().Style(s.Width(s.Fill), s.Height(9), s.Radius(5), s.Background(settingsInk(settingsInkEdge))).Children(func() {
			for _, p := range storageParts {
				if n := p.value(u); n > 0 {
					ui.Box().Style(s.Height(s.Fill), s.MinWidth(1), s.Background(p.color), s.Grow(float32(n)/float32(u.total())))
				}
			}
		})
		ui.Row().Style(s.Width(s.Fill), s.Align(s.Center), s.Gap(uiInsetPanel)).Children(func() {
			for _, p := range storageParts {
				ui.Box().Style(s.Width(8), s.Height(8), s.Radius(4), s.Background(p.color))
				ui.Column().Style(s.Grow(1), s.Gap(uiSpacing)).Children(func() {
					settingsLabel(settingsText(p.label)).Style(s.FontSize(settingsTextSize(12)))
					settingsLabel(storageSize(p.value(u))).Style(s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextMuted)))
				})
			}
			settingsHelp(func() string { return settingsText("storageOtherHelp") })
		})
	})
}

var storageColors = []s.Color{s.Hex("#4285ea"), s.Hex("#18ac91"), s.Hex("#9972d7"), s.Hex("#e59a43"), s.Hex("#df6983"), s.Hex("#49adcd"), s.Hex("#8e9bac")}

func (st *storageSettings) ring(rows []storageRow) {
	ring := ui.Column().Style(s.Width(132), s.Height(132), s.NoShrink(true), s.Align(s.Center), s.Justify(s.Center), s.Gap(uiSpacing))
	ring.Children(func() {
		settingsLabel(func() string {
			if selected := st.summary.Get().selected; selected > 0 {
				return storageSize(selected)
			}
			return storageSize(st.summary.Get().eligible)
		}).Style(s.FontSize(settingsTextSize(16)), s.FontWeight(600))
		settingsLabel(func() string {
			if st.summary.Get().selected > 0 {
				return settingsText("storageChosen")
			}
			return settingsText("storageEligible")
		}).Style(s.MaxWidth(92), s.TextAlign(s.Center), s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextMuted)))
	})
	var weights []*ui.Animated
	for i := range min(len(rows), len(storageColors)) {
		group := rows[i : i+1]
		if i == len(storageColors)-1 {
			group = rows[i:]
		}
		weights = append(weights, ui.Spring(func() float32 {
			sum := st.summary.Get().selected
			var n int64
			for _, row := range group {
				if sum == 0 || row.selected.Get() {
					n += row.sizes[st.period.Get()]
				}
			}
			if sum == 0 {
				sum = st.summary.Get().eligible
			}
			return float32(n) / float32(max(1, sum))
		}, settingsSelectionTransition))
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
			p.FillPath(arc.Close(), storageColors[i])
			start += span
		}
	})
}

var storageDetachedIcon = settingsIcon(`<path d="M3 4h18v4H3zM5 8v12h14V8M10 12h4"/>`)
var storageRemovedIcon = settingsIcon(`<path d="M4 5h16M4 11h12M4 17h5m5 0h7"/><circle cx="17.5" cy="17" r="5"/>`)
var storageMissingIcon = settingsIcon(`<path d="M14 3H5v18h14V8l-5-5Zm0 0v5h5M12 11v3m0 3v.1"/>`)

func (st *storageSettings) itemRow(item storageRow, i int, source bool) {
	color := storageColors[min(i, len(storageColors)-1)]
	body := func() {
		ui.Box().Style(s.Width(26), s.Height(settingsControlHeight), s.Radius(settingsControlRadius), s.Align(s.Center), s.Justify(s.Center), s.Background(color)).Children(func() {
			if specialHistory(item.id) {
				icon := storageDetachedIcon
				if item.id == missingHistory {
					icon = storageMissingIcon
				} else if item.id == removedHistory {
					icon = storageRemovedIcon
				}
				ui.Icon(icon).Style(s.Width(16), s.Height(16), s.TextColor(s.Hex("#ffffff")))
				return
			}
			settingsLabel(strings.ToUpper(string([]rune(item.title)[0]))).Style(s.FontWeight(600), s.TextColor(s.Hex("#ffffff")))
		})
		ui.Column().Style(s.Grow(1), s.MinWidth(0), s.Gap(uiSpacing)).Children(func() {
			settingsLabel(item.title).Style(s.Width(s.Fill), s.SingleLine(true))
			if !source && (item.cards != 1 || item.feed != "") {
				settingsLabel(item.note).Style(s.Width(s.Fill), s.SingleLine(true), s.FontSize(settingsTextSize(11)), s.TextColor(settingsInk(settingsInkTextMuted)))
			}
		})
		settingsLabel(func() string { return storageSize(item.sizes[st.period.Get()]) }).Style(s.TextColor(settingsInk(settingsInkTextSecondary)))

		if source {
			settingsLabel("›").Style(s.FontSize(settingsTextSize(18)), s.TextColor(settingsInk(settingsInkTextMuted)))
		}
	}
	ui.Row().Style(s.Width(s.Fill), s.Height(46), s.Align(s.Center)).Children(func() {
		label := item.title
		if source {
			ui.ButtonBase().Label(item.title).Style(s.Grow(1), s.MinWidth(0), s.Height(s.Fill), s.Padding(0, settingsControlInset), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(uiInsetPanel), s.Radius(settingsFieldRadius), s.Hover(s.Background(s.Palette.SurfaceHover))).OnClick(func() { st.source.Set(item.id); st.feedback.Set("") }).Children(body)
			label = locales.StorageSelect(item.title)
		}
		check := ui.CheckboxBase(item.selected).OnChange(func() { st.feedback.Set("") }).Key(item.id).Label(label).Style(s.Height(46), s.Padding(0, settingsRowInset), s.Gap(uiInsetPanel)).FocusRing(false)
		if !source {
			check.Style(s.Grow(1))
		}
		check.Children(func() {
			if !source {
				body()
			}
			box := ui.Box().Style(s.Width(16), s.Height(16), s.Radius(8), s.BorderWidth(1.5), s.BorderColor(color), s.Background(func() s.Color {
				if item.selected.Get() {
					return color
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
		})
		check.DrawOver(func(p *ui.Painter, r ui.Rect) {
			if check.FocusVisible() {
				settingsControlFocus(p, r, settingsFieldRadius)
			}
		})
	})
}
