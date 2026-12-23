package app

import (
	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

func (settings *nativeSettings) aboutView() {
	c := ui.Current()
	settingsGroup(func() {
		ui.Row().Style(s.Width(s.Fill), s.Padding(settingsRowInset), s.Gap(settingsRowInset)).Children(func() {
			ui.Image(func() ui.ImageSource { return settingsIconBitmaps[settings.iconColor.Get()] }).Style(s.Width(40), s.Height(40), s.NoShrink(true)).Label("NewsNext")
			ui.Column().Style(s.Grow(1), s.MinWidth(0), s.Gap(uiSpacing)).Children(func() {
				ui.Text("NewsNext").Style(s.FontSize(settingsTextSize(14)), s.FontWeight(600), s.TextColor(settingsInk(settingsInkTextPrimary)), s.SingleLine(true))
				ui.Text(settingsText("appTagline")).Style(s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextFaint)), s.Width(s.Fill))
			})
			version := settingsText("developmentBuild")
			if value := mygo.App.Version(); value != "" {
				version = "v" + value
			}
			ui.Text(version).Style(s.FontSize(settingsTextSize(11)), s.TextColor(settingsInk(settingsInkTextFaint)), s.Background(settingsInk(settingsInkControl)), s.Padding(uiSpacing, uiInsetPanel), s.Radius(settingsFieldRadius), s.NoShrink(true)).Label(settingsText("appVersion") + ": " + version)
		})
		ui.Divider().Style(s.Background(settingsInk(settingsInkControl)))
		ui.Row().Style(s.Width(s.Fill), s.Padding(settingsRowInset), s.Gap(uiSpacing)).Children(func() {
			ui.Text(settingsText("developedBy")).Style(s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextFaint)))
			ui.Text("ourongxing").Style(s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextSecondary)))
		})
		ui.Divider().Style(s.Background(settingsInk(settingsInkControl)))
		ui.Column().Style(s.Width(s.Fill), s.Padding(settingsRowInset), s.Gap(uiInsetPanel)).Children(func() {
			ui.Text("Copyright © 2026 ourongxing").Style(s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextSecondary)))
			ui.Text(settingsText("licenseNotice")).Style(s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextFaint)), s.Width(s.Fill))
			ui.Row().Style(s.Gap(uiInsetPanel)).Children(func() {
				for _, link := range []struct{ label, url string }{
					{settingsText("website"), "https://newsnext.app/"},
					{settingsText("support"), "https://newsnext.app/support"},
					{"MPL-2.0", "https://www.mozilla.org/MPL/2.0/"},
				} {
					settingsAction(link.label).Style(s.Height(24), s.Padding(0, settingsControlInset)).OnClick(func() {
						c.OpenURL(link.url)
					})
				}
			})
		})
	})
	ui.Show(func() bool { return settings.app.updateChecks.Get().available }, func() {
		settingsHeading("updates")
		settingsGroup(func() {
			settingsRow("checkForUpdates", "", func() {
				settingsAction(settingsText("checkForUpdates")).Label(settingsText("aboutMenu") + ": " + settingsText("checkForUpdates")).OnClick(func() {
					settings.app.checkUpdates()
				})
			})
			settingsToggle("automaticChecks", "", func() bool { return settings.app.updateChecks.Get().automatic }, nil, settings.app.setAutomaticUpdateChecks)
		})
	})
}
