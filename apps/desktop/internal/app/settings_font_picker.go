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
	field := ui.Row().Key("font-picker").Style(s.Width(settingsPickerWidth), s.Height(settingsControlHeight), s.Padding(0, settingsControlInset), s.Gap(uiInsetPanel), s.Radius(settingsControlRadius), settingsControlFill(true))
	field.Children(func() {
		combo := ui.ComboboxBase(query)
		combo.Input.AutoComplete(ui.AutoCompleteList).Style(s.Grow(1), s.MinWidth(0), s.Height(settingsControlHeight), s.Padding(0), s.FontSize(settingsTextSize(13)), s.FontWeight(400),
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
		field.Draw(func(p *ui.Painter, r ui.Rect) {
			settingsGlassSurface(p, r, settingsControlRadius, .09)
		}).DrawOver(func(p *ui.Painter, r ui.Rect) {
			if combo.Input.FocusVisible() && !ui.Untrack(combo.Open) {
				settingsControlFocus(p, r, settingsControlRadius)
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
		ui.Show(combo.Open, func() {
			// Choose the roomier side once per opening, independent of the match count.
			anchor := field.Bounds()
			side := ui.SideBottom
			if anchor.Y > c.Size().Peek().Height-anchor.Y-anchor.H {
				side = ui.SideTop
			}
			combo.Popup(func(panel ui.Element) {
				// Anchor to the editable text, accounting for field and panel padding.
				settingsPickerPanel(panel).Style(s.X(-settingsControlInset - uiInsetPopup))
				ui.ScrollView().Style(s.Width(s.Fill), s.MaxHeight(8*settingsControlHeight)).Scrollbars(true).Children(func() {
					combo.Empty(func() {
						ui.Text(settingsText("noMatchingFonts")).Style(s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextMuted)), s.Padding(settingsControlInset)).Role(ui.RoleStatus)
					})
					ui.For(matches, func(font string) string { return font }, func(font string) {
						item := settingsPickerItem(combo.Item(font), font, func() bool { return font == current() })
						item.Style(s.Dynamic(func() s.Attr { return s.Checked(s.Background(settingsInkForTheme(c.Theme(), settingsInkHover))) })).OnClick(func() {
							if font != ui.Untrack(current) {
								change(font)
							}
						})
					})
				})
			}, ui.Placement{Side: side, Align: s.Start, Offset: uiSpacing})
		})
	})
}
