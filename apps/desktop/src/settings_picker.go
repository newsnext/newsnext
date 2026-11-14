package main

import (
	"slices"

	"github.com/egoist/mygo/ui"
)

const (
	settingsPickerRadius      float32 = 13
	settingsPickerPanelRadius float32 = 17
)

func settingsPickerChevron(p *ui.Painter, r ui.Rect) {
	size := min(r.W, r.H)
	x, y := r.X+(r.W-size)/2, r.Y+(r.H-size)/2
	var path ui.Path
	path.MoveTo(x+size*.1, y+size*.3).LineTo(x+size*.5, y+size*.7).LineTo(x+size*.9, y+size*.3)
	p.StrokePath(&path, 1.5, settingsInkForTheme(p.Theme(), settingsInkTextMuted))
}

func settingsPickerCheck(c *ui.Context, checked bool) {
	ui.Box(c).Size(14, 14).Shrink(0).Draw(func(p *ui.Painter, r ui.Rect) {
		if checked {
			var check ui.Path
			check.MoveTo(r.X+r.W*.2, r.Y+r.H*.52).LineTo(r.X+r.W*.42, r.Y+r.H*.74).LineTo(r.X+r.W*.82, r.Y+r.H*.26)
			p.StrokePath(&check, 1.6, settingsInkForTheme(p.Theme(), settingsInkTextSecondary))
		}
	})
}

type settingsChoice struct {
	value, label string
	disabled     bool
}

func settingsPicker(c *ui.Context, key, current string, options []settingsChoice, change func(string)) {
	theme := c.Theme()
	pickerInk := settingsInk(c, settingsInkTextBody)
	selected := current
	pick := ui.SelectBase(c.Key(key), &selected)
	label := current
	for _, option := range options {
		if option.value == current {
			label = option.label
		}
	}
	pick.Trigger.Width(180).Height(26).Padding(0, 10).Gap(10).Radius(settingsPickerRadius).Border(0, ui.Transparent).Background(settingsControlFill(c, pick.Trigger, true)).TextColor(pickerInk).FocusRing(false).Label(settingsText(key))
	if pick.Open() {
		pick.Trigger.Background(ui.Transparent)
	}
	pick.Trigger.Draw(func(p *ui.Painter, r ui.Rect) {
		if !pick.Open() {
			settingsGlassSurface(p, r, settingsPickerRadius, .09)
		}
	}).DrawOver(func(p *ui.Painter, r ui.Rect) {
		if pick.Trigger.FocusVisible() && !pick.Open() {
			p.Stroke(ui.Rect{X: r.X + 2, Y: r.Y + 2, W: r.W - 4, H: r.H - 4}, theme.Focus, settingsPickerRadius-2, 1)
		}
	}).Children(func() {
		if pick.Open() {
			return
		}
		settingsLabel(c, label).SingleLine().Grow(1).MinWidth(0)
		ui.Box(c).Size(14, 14).Shrink(0).Draw(settingsPickerChevron)
	})
	wasOpen := ui.Local(pick.Trigger, "was-open", func() bool { return false })
	pick.Popup(func(panel ui.Element) {
		activeIndex := max(0, slices.IndexFunc(options, func(option settingsChoice) bool { return option.value == current }))
		trigger := pick.Trigger.Bounds()
		windowWidth, windowHeight := c.Size()
		contentAbove := float32(activeIndex) * 26
		contentBelow := float32(max(0, len(options)-activeIndex-1)) * 26
		availableAbove := max(0, trigger.Y-8)
		availableBelow := max(0, windowHeight-trigger.Y-trigger.H-8)
		const remainingHeight float32 = 260 - 8 - 26
		above := min(contentAbove, availableAbove, remainingHeight/2)
		below := min(contentBelow, availableBelow, remainingHeight-above)
		above = min(contentAbove, availableAbove, remainingHeight-below)
		viewportHeight := above + 26 + below
		height := viewportHeight + 8
		x := max(4, min(trigger.X-4, windowWidth-4-188))
		y := trigger.Y - 4 - above
		panel.AttachTo(pick.Trigger, ui.AnchorCenter, ui.AnchorCenter).
			Margin(y-(trigger.Y+trigger.H/2-height/2), 0, 0, x-(trigger.X+trigger.W/2-94)).
			Width(188).Height(height).Padding(4).Radius(settingsPickerPanelRadius)
		panel.Background(theme.Background).Border(0, ui.Transparent).Shadow(0, 4, 14, 0, ui.RGBA(0, 0, 0, .16)).Draw(func(p *ui.Painter, r ui.Rect) {
			settingsGlassRim(p, r, settingsPickerPanelRadius, .045)
		})
		scroll := ui.Local(panel, "scroll", func() ui.ScrollState { return ui.ScrollState{} })
		if !*wasOpen {
			scroll.Y = contentAbove - above
		}
		ui.Scroll(c.Key("picker-options")).FillWidth().Height(viewportHeight).Scrollbars(true).KeepScrollbars(true).TrackScroll(scroll).Children(func() {
			for _, option := range options {
				item := pick.Item(option.value).Height(26).Padding(0, 10).Gap(10).Radius(settingsPickerRadius).TextColor(pickerInk).Disabled(option.disabled)
				checked := option.value == current
				if item.Hovered() || (item.Highlighted() && pick.Trigger.FocusVisible()) {
					item.Background(settingsInk(c, settingsInkHover))
				}
				item.DrawOver(func(p *ui.Painter, r ui.Rect) {
					if item.Highlighted() && pick.Trigger.FocusVisible() {
						p.Stroke(ui.Rect{X: r.X + 2, Y: r.Y + 2, W: r.W - 4, H: r.H - 4}, theme.Focus, settingsPickerRadius-2, 1)
					}
				})
				item.Children(func() {
					settingsLabel(c, option.label).SingleLine().Grow(1).MinWidth(0)
					settingsPickerCheck(c, checked)
				})
			}
		})
	})
	*wasOpen = pick.Open()
	if pick.Trigger.Changed() {
		change(selected)
	}
}
