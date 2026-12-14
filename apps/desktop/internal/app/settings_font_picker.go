package app

import (
	"slices"
	"strings"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

func settingsFontPicker(current func() string, fonts func() []string, change func(string)) {
	c := ui.Current()
	query := ui.NewSignal(ui.Untrack(current))
	field := ui.Row().Key("font-picker").Style(s.Width(180), s.Height(26), s.Padding(0, 10), s.Gap(10), s.Radius(settingsPickerRadius), settingsControlFill(true))
	field.Children(func() {
		combo := ui.ComboboxBase(query)
		combo.Input.AutoComplete(ui.AutoCompleteList).Style(s.Grow(1), s.MinWidth(0), s.Height(26), s.Padding(0), s.FontSize(settingsTextSize(13)), s.FontWeight(400),
			s.TextColor(settingsInk(settingsInkTextBody)), s.Background(s.Transparent), s.BorderWidth(0)).
			FocusRing(false).Label(settingsText("font"))
		arrow := ui.ButtonBase().Style(s.Width(14), s.Height(20), s.NoShrink(true), s.Background(s.Transparent), s.BorderWidth(0)).
			FocusRing(false).KeepFocus().Label(settingsText("font"))
		arrow.Draw(settingsPickerChevron).OnClick(func() {
			combo.Input.Focus()
			combo.SetOpen(!ui.Untrack(combo.Open))
		})
		restore := func() {
			font := ui.Untrack(current)
			if combo.Input.Valid() && query.Peek() != font && !ui.Untrack(combo.Open) {
				query.Set(font)
				// ComboboxBase also opens on programmatic text changes while focused.
				ui.Flush()
				combo.Close()
			}
		}
		ui.Watch(current, func(string, string) { c.Post(restore) })
		ui.Watch(combo.Open, func(open, previous bool) {
			if open && !combo.Filtering() {
				combo.Input.SetTextSelection(0, len([]rune(query.Peek())))
			} else if !open && previous {
				c.Post(restore)
			}
		})
		field.Style(s.Dynamic(func() s.Attr {
			if combo.Open() {
				return s.Of(s.Radius(settingsPickerPanelRadius, settingsPickerPanelRadius, 0, 0), s.Background(s.Palette.Background))
			}
			return s.Attr{}
		})).Draw(func(p *ui.Painter, r ui.Rect) {
			if ui.Untrack(combo.Open) {
				settingsGlassRim(p, r, settingsPickerPanelRadius, .045)
			} else {
				settingsGlassSurface(p, r, settingsPickerRadius, .09)
			}
		}).DrawOver(func(p *ui.Painter, r ui.Rect) {
			if combo.Input.FocusVisible() && !ui.Untrack(combo.Open) {
				settingsControlFocus(p, r, settingsPickerRadius)
			}
		})
		ui.Effect(func() { combo.Open(); combo.Input.FocusVisible(); field.Repaint() })
		matches := ui.NewMemoFunc(func() []string {
			names := fonts()
			if !combo.Filtering() {
				return names
			}
			filter := strings.ToLower(strings.TrimSpace(query.Get()))
			var prefix, contains []string
			for _, font := range names {
				name := strings.ToLower(font)
				if strings.HasPrefix(name, filter) {
					prefix = append(prefix, font)
				} else if strings.Contains(name, filter) {
					contains = append(contains, font)
				}
			}
			return append(prefix, contains...)
		}, slices.Equal)
		combo.Popup(func(panel ui.Element) {
			panel.Style(s.Width(180), s.Padding(0, 4, 4), s.Radius(0, 0, settingsPickerPanelRadius, settingsPickerPanelRadius),
				s.Background(s.Palette.Background), s.BorderWidth(0), s.Shadow(s.BoxShadow{Y: 6, Blur: 16, Color: s.RGBA(0, 0, 0, .14)}),
				s.X(-10))
			ui.ScrollView().Style(s.Width(s.Fill), s.MaxHeight(208)).Scrollbars(true).Children(func() {
				combo.Empty(func() {
					ui.Text(settingsText("noMatchingFonts")).Style(s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextMuted)), s.Padding(8, 6)).Role(ui.RoleStatus)
				})
				ui.For(matches, func(font string) string { return font }, func(font string) {
					item := combo.Item(font).Style(s.Width(s.Fill), s.Height(26), s.Padding(0, 6), s.Gap(10), s.Radius(settingsPickerRadius),
						s.TextColor(settingsInk(settingsInkTextBody)), s.Dynamic(func() s.Attr { return s.Checked(s.Background(settingsInkForTheme(c.Theme(), settingsInkHover))) })).OnClick(func() {
						if font != ui.Untrack(current) {
							change(font)
						}
					})
					item.Children(func() {
						settingsLabel(font).Style(s.SingleLine(true), s.Grow(1), s.MinWidth(0))
						settingsPickerCheck(func() bool { return font == current() })
					})
				})
			})
		}, ui.Placement{Side: ui.SideBottom, Align: s.Start})
	})
}
