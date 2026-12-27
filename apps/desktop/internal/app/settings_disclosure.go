package app

import (
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

const settingsRowIconSize = 24

var settingsPlusIcon = settingsIcon(`<path d="M5 12h14M12 5v14"/>`)
var settingsChevronIcon = settingsIcon(`<path d="m9 6 6 6-6 6"/>`)
var settingsExpandedIcon = settingsIcon(`<path d="m6 9 6 6 6-6"/>`)

func settingsChevron(expanded func() bool) {
	ui.DynamicOn(expanded, func(open bool) {
		icon := settingsChevronIcon
		if open {
			icon = settingsExpandedIcon
		}
		ui.Icon(icon).Style(s.Width(16), s.Height(16), s.NoShrink(true), s.TextColor(settingsInk(settingsInkTextMuted)))
	})
}

func settingsSecondary(key string) ui.Element {
	button := ui.Button(settingsText(key)).Style(s.Height(settingsControlHeight), s.Padding(0, settingsControlInset),
		s.FontSize(settingsTextSize(12)), s.Radius(settingsControlRadius), s.BorderWidth(0)).FocusRing(false)
	return settingsButtonSurface(button, false)
}

func settingsDisclosurePanel(body func()) {
	panel := ui.Column().Style(settingsDisclosurePanelStyle(), s.Padding(uiSpacing, settingsRowInset, uiInsetReading, settingsRowInset+settingsRowIconSize+uiInsetPanel), s.Gap(uiInsetPanel))
	panel.Children(body)
	ui.Watch(panel.Size().Get, func(size, previous ui.Size) {
		if size.Height <= previous.Height {
			return
		}
		if previous.Height == 0 {
			revealSettingsPanel(panel)
		} else {
			panel.ScrollIntoView(ui.ScrollIntoViewOptions{})
		}
	})
}

// Layout reports the full height before the disclosure finishes opening.
func revealSettingsPanel(panel ui.Element) {
	ui.OnCleanup(ui.Current().After(settingsControlTransition.Duration, func() {
		panel.ScrollIntoView(ui.ScrollIntoViewOptions{})
	}))
}

func settingsDisclosurePanelStyle() s.Attr {
	return s.Of(s.Width(s.Fill), ui.Animate(&ui.Transition{Animation: settingsControlTransition}), s.Enter(s.Collapse(true)), s.Exit(s.Collapse(true)))
}

func settingsAddDisclosure(adding *ui.Signal[bool], hasSaved func() bool, prompt, help func() string, actions, body func()) {
	picker := ui.Column().Style(s.Width(s.Fill))
	picker.Children(func() {
		ui.Row().Style(s.Width(s.Fill), s.Padding(0, uiSpacing, 0, uiInsetPanel)).Children(func() {
			trigger := ui.CollapsibleBase(adding).Trigger.Label(prompt).FocusRing(false).Style(s.Height(settingsControlHeight),
				s.Padding(0, settingsControlInset), s.Gap(settingsRowInset), s.Radius(settingsControlRadius))
			settingsButtonSurface(trigger, false).Children(func() {
				ui.Show(func() bool { return hasSaved() && !adding.Get() }, func() {
					ui.Icon(settingsPlusIcon).Style(s.Width(16), s.Height(16))
				}, func() { settingsChevron(adding.Get) })
				settingsLabel(prompt).Style(s.FontSize(settingsTextSize(12)), s.FontWeight(500))
			})
			settingsHelpAfter(help, &trigger)
			ui.Box().Style(s.Grow(1))
			if actions != nil {
				ui.Show(adding.Get, actions)
			}
		})
		ui.Show(adding.Get, func() {
			ui.Column().Style(settingsDisclosurePanelStyle(), s.Padding(uiInsetPanel, 0, 0)).Children(body)
		})
	})
	ui.Watch(adding.Get, func(open, _ bool) {
		if open && hasSaved() {
			revealSettingsPanel(picker)
		}
	})
}
