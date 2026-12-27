package app

import (
	"slices"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

func settingsPickerPanel(panel ui.Element) ui.Element {
	return panel.Style(s.Width(settingsPickerPanelWidth), s.Padding(uiInsetPopup), s.Radius(settingsPickerPanelRadius),
		s.Background(s.Palette.Background), s.BorderWidth(0), s.Shadow(s.BoxShadow{Y: 4, Blur: 14, Color: s.RGBA(0, 0, 0, .16)})).
		Draw(func(p *ui.Painter, r ui.Rect) { settingsGlassRim(p, r, settingsPickerPanelRadius, .045) })
}

func settingsPickerItem(item ui.Element, label string, checked func() bool) ui.Element {
	return item.Style(s.Width(s.Fill), s.Height(settingsControlHeight), s.Padding(0, settingsControlInset), s.Gap(uiInsetPanel), s.Radius(settingsControlRadius),
		s.TextColor(settingsInk(settingsInkTextBody))).Children(func() {
		settingsLabel(label).Style(s.SingleLine(true), s.Grow(1), s.MinWidth(0)).TooltipTruncated()
		settingsPickerCheck(checked)
	})
}

func settingsPickerChevron(p *ui.Painter, r ui.Rect) {
	size := min(r.W, r.H)
	x, y := r.X+(r.W-size)/2, r.Y+(r.H-size)/2
	var path ui.Path
	path.MoveTo(x+size*.1, y+size*.3).LineTo(x+size*.5, y+size*.7).LineTo(x+size*.9, y+size*.3)
	p.StrokePath(&path, 1.5, settingsInkForTheme(p.Theme(), settingsInkTextMuted))
}

func settingsPickerCheck(checked func() bool) {
	box := ui.Box().Style(s.Width(14), s.Height(14), s.NoShrink(true))
	box.Draw(func(p *ui.Painter, r ui.Rect) {
		if ui.Untrack(checked) {
			var mark ui.Path
			mark.MoveTo(r.X+r.W*.2, r.Y+r.H*.52).LineTo(r.X+r.W*.42, r.Y+r.H*.74).LineTo(r.X+r.W*.82, r.Y+r.H*.26)
			p.StrokePath(&mark, 1.6, settingsInkForTheme(p.Theme(), settingsInkTextSecondary))
		}
	})
	ui.Effect(func() { checked(); box.Repaint() })
}

type settingsChoice struct {
	value, label string
	disabled     bool
}

func settingsOption(choices []settingsChoice, value string) settingsChoice {
	for _, choice := range choices {
		if choice.value == value {
			return choice
		}
	}
	return settingsChoice{value: value, label: value}
}

func settingsPicker(key string, current func() string, choices func() []settingsChoice, change func(string)) {
	settingsPickerMenu(key, true, current, choices, change)
}

func settingsPickerMenu(key string, alignSelection bool, current func() string, choices func() []settingsChoice, change func(string)) {
	c := ui.Current()
	options := ui.NewMemoFunc(choices, slices.Equal)
	confirmed := ui.NewMemo(func() settingsChoice {
		return settingsOption(options.Get(), current())
	})
	selected := ui.NewSignal(confirmed.Peek())
	ui.Watch(confirmed.Get, func(option, _ settingsChoice) { selected.Set(option) })
	open := ui.NewSignal(false)
	pick := ui.SelectBaseOpen(selected, open)
	trigger := pick.Trigger.Key(key).Style(s.Width(settingsPickerWidth), s.Height(settingsControlHeight), s.Padding(0, settingsControlInset), s.Gap(uiInsetPanel), s.Radius(settingsControlRadius),
		s.BorderWidth(0), s.TextColor(settingsInk(settingsInkTextBody)), settingsControlFill(true),
		s.Opacity(func() float32 {
			if open.Get() {
				return 0
			}
			return 1
		})).FocusRing(false).Label(settingsText(key))
	trigger.Draw(func(p *ui.Painter, r ui.Rect) { settingsGlassSurface(p, r, settingsControlRadius, .09) }).
		DrawOver(func(p *ui.Painter, r ui.Rect) {
			if trigger.FocusVisible() {
				settingsControlFocus(p, r, settingsControlRadius)
			}
		}).Children(func() {
		settingsLabel(func() string { return confirmed.Get().label }).Style(s.SingleLine(true), s.Grow(1), s.MinWidth(0)).TooltipTruncated()
		ui.Box().Style(s.Width(14), s.Height(14), s.NoShrink(true)).Draw(settingsPickerChevron)
	})
	trigger.OnChange(func() {
		if next := selected.Peek().value; next != confirmed.Peek().value {
			change(next)
		}
		selected.Set(confirmed.Peek())
	})
	ui.Show(open, func() {
		triggerBounds := trigger.Bounds()
		size := c.Size().Peek()
		items := options.Peek()
		index := max(0, slices.Index(items, confirmed.Peek()))
		aboveContent := float32(index) * settingsControlHeight
		belowContent := float32(max(0, len(items)-index-1)) * settingsControlHeight
		availableAbove := max(0, triggerBounds.Y-2*uiInsetPopup)
		availableBelow := max(0, size.Height-triggerBounds.Y-triggerBounds.H-2*uiInsetPopup)
		const remaining float32 = 260 - 2*uiInsetPopup - settingsControlHeight
		above := min(aboveContent, availableAbove, remaining/2)
		below := min(belowContent, availableBelow, remaining-above)
		above = min(aboveContent, availableAbove, remaining-below)
		if !alignSelection {
			// Keep all retention choices in view even for the last row in the window.
			extent := min(aboveContent+belowContent, availableAbove+availableBelow)
			above = min(availableAbove, max(aboveContent, extent-availableBelow))
			below = extent - above
		}
		pick.Popup(func(panel ui.Element) {
			settingsPickerPanel(panel).Style(s.Height(settingsControlHeight + 2*uiInsetPopup + above + below))
			// Track the option list directly so opening focus respects the trigger's offset near window edges.
			scroll := ui.NewScrollState()
			scroll.ScrollTo(0, max(0, aboveContent-above))
			list := pick.Items(options, func(option settingsChoice, item ui.Element) {
				settingsPickerItem(item, option.label, func() bool { return option.value == current() && !option.disabled })
				item.Style(s.Dynamic(func() s.Attr {
					hover := s.Background(settingsInkForTheme(c.Theme(), settingsInkHover))
					return s.Of(s.Hover(hover), s.FocusVisible(hover))
				})).FocusRing(false)
				item.DrawOver(func(p *ui.Painter, r ui.Rect) {
					if item.FocusVisible() {
						settingsControlFocus(p, r, settingsControlRadius)
					}
				})
			})
			list.RowHeight(settingsControlHeight).ItemLabel(func(option settingsChoice) string { return option.label }).
				ItemDisabled(func(option settingsChoice) bool { return option.disabled })
			list.Style(s.Width(s.Fill), s.Height(settingsControlHeight+above+below)).Scrollbars(true).KeepScrollbars(true).TrackScroll(scroll)
		}, ui.Placement{Side: ui.SideBottom, Align: s.Center, Offset: -triggerBounds.H - uiInsetPopup - above})
	})
}
