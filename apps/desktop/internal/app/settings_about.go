package app

import (
	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

func (settings *nativeSettings) aboutView() {
	c := ui.Current()
	ui.Show(func() bool { return !settings.expandedSidebar.Get() }, func() {
		settingsIdentity().Style(s.Padding(0, settingsRowInset, uiInsetReading))
	})

	updates := func() bool { return settings.app.updateChecks.Get().available }
	settingsGroup(func() {
		settingsRowBase().Children(func() {
			settingsLabel(settingsText("appVersion")).Style(s.NoShrink(true))
			version := settingsText("developmentBuild")
			if value := mygo.App.Version(); value != "" {
				version = "v" + value
			}
			settingsLabel(version).Style(s.Grow(1), s.MinWidth(0), s.TextAlign(s.End), s.TextColor(settingsInk(settingsInkTextSecondary)))
			ui.Show(updates, func() {
				settingsAction(settingsText("checkForUpdates")).Style(s.NoShrink(true)).OnClick(settings.app.checkUpdates)
			})
		})
		ui.Show(updates, func() {
			settingsToggle("automaticChecks", "", func() bool { return settings.app.updateChecks.Get().automatic }, nil, settings.app.setAutomaticUpdateChecks)
		})
	})

	ui.Box().Style(s.Height(uiInsetReading))
	settingsGroup(func() {
		for _, link := range []struct{ label, url string }{
			{settingsText("website"), "https://newsnext.app/"},
			{settingsText("support"), "https://newsnext.app/support"},
		} {
			settingsButtonRow().Role(ui.RoleLink).Label(link.label).OnClick(func() { c.OpenURL(link.url) }).Children(func() {
				settingsLabel(link.label).Style(s.Grow(1))
				ui.Icon(phArrowSquareOut).Style(s.Width(14), s.Height(14), s.TextColor(settingsInk(settingsInkTextMuted)))
			})
		}
	})
	ui.Row().Style(s.Width(s.Fill), s.Padding(uiInsetPanel, settingsRowInset-settingsControlInset, 0, settingsRowInset), s.Align(s.Center)).Children(func() {
		ui.Text("© 2026 ourongxing").Style(s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextMuted)), s.Grow(1))
		settingsLink("MPL-2.0", "https://www.mozilla.org/MPL/2.0/", false).Role(ui.RoleLink).Description(settingsText("licenseNotice"))
	})
}
