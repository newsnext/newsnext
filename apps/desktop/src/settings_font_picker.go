package main

import (
	"strings"
	"unicode/utf8"

	"github.com/egoist/mygo/ui"
)

func settingsFontPicker(c *ui.Context, current string, fonts []string, change func(string)) {
	theme := c.Theme()
	field := ui.Row(c.Key("font-picker")).Width(180).Height(26).Padding(0, 10).Gap(10).Radius(settingsPickerRadius)
	field.Background(settingsControlFill(c, field, true))
	query := ui.Local(field, "query", func() string { return current })
	wasOpen := ui.Local(field, "open", func() bool { return false })
	var combo ui.ComboboxParts
	field.Children(func() {
		combo = ui.ComboboxBase(c, query)
		combo.Input.Grow(1).MinWidth(0).Height(26).Padding(0).FontSize(settingsTextSize(c, 13)).FontWeight(400).TextColor(settingsInk(c, settingsInkTextBody)).Background(ui.Transparent).Border(0, ui.Transparent).FocusRing(false).AutoComplete(ui.AutoCompleteList).Label(settingsText("font"))
		arrow := ui.ButtonBase(c).Size(14, 20).Shrink(0).Background(ui.Transparent).Border(0, ui.Transparent).FocusRing(false).Label(settingsText("font"))
		arrow.Draw(settingsPickerChevron)
		if arrow.Clicked() {
			combo.Input.Focus()
			combo.SetOpen(!*wasOpen)
		}
	})
	if combo.Open() && !*wasOpen {
		combo.Input.SetTextSelection(0, utf8.RuneCountInString(*query))
	}
	if combo.Open() {
		field.Radius(settingsPickerPanelRadius, settingsPickerPanelRadius, 0, 0).Background(theme.Background)
	}
	field.Draw(func(p *ui.Painter, r ui.Rect) {
		if combo.Open() {
			settingsGlassRim(p, r, settingsPickerPanelRadius, .045)
		} else {
			settingsGlassSurface(p, r, settingsPickerRadius, .09)
		}
	}).DrawOver(func(p *ui.Painter, r ui.Rect) {
		if combo.Input.FocusVisible() && !combo.Open() {
			settingsControlFocus(p, r, settingsPickerRadius)
		}
	})
	matches := fonts
	if combo.Filtering() {
		matches = nil
		queryText := strings.ToLower(strings.TrimSpace(*query))
		var contains []string
		for _, font := range fonts {
			name := strings.ToLower(font)
			if strings.HasPrefix(name, queryText) {
				matches = append(matches, font)
			} else if strings.Contains(name, queryText) {
				contains = append(contains, font)
			}
		}
		matches = append(matches, contains...)
	}
	combo.Popup(func(panel ui.Element) {
		panel.AttachTo(field, ui.AnchorBottomLeft, ui.AnchorTopLeft).Width(180).Padding(0, 4, 4).Radius(0, 0, settingsPickerPanelRadius, settingsPickerPanelRadius).Background(theme.Background).Border(0, ui.Transparent).Shadow(0, 6, 16, 0, ui.RGBA(0, 0, 0, .14))
		ui.Scroll(c).FillWidth().MaxHeight(208).Scrollbars(true).Children(func() {
			if len(matches) == 0 {
				ui.Text(c, settingsText("noMatchingFonts")).FontSize(settingsTextSize(c, 12)).TextColor(settingsInk(c, settingsInkTextMuted)).Padding(8, 6).Role(ui.RoleStatus)
			}
			for _, font := range matches {
				item := combo.Item(font).FillWidth().Height(26).Padding(0, 6).Gap(10).Radius(settingsPickerRadius)
				background := ui.Transparent
				if item.Hovered() || (item.Highlighted() && combo.Input.FocusVisible()) {
					background = settingsInk(c, settingsInkHover)
				}
				item.Background(background).TextColor(settingsInk(c, settingsInkTextBody)).Children(func() {
					settingsLabel(c, font).SingleLine().Grow(1).MinWidth(0)
					settingsPickerCheck(c, font == current)
				})
			}
		})
	})
	if font, chosen := combo.Chosen(); chosen {
		if *query != font {
			*query = font
			c.Invalidate()
		}
		if font != current {
			change(font)
		}
	} else if !combo.Open() && *query != current {
		*query = current
		c.Invalidate()
	}
	*wasOpen = combo.Open()
}
