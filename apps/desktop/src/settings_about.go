package main

import (
	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
)

func (s *nativeSettings) aboutView(c *ui.Context) {
	settingsGroup(c, func() {
		ui.Row(c).FillWidth().Padding(14, 12).Gap(12).Children(func() {
			ui.Image(c, settingsIconBitmaps[s.app.selectedIconColor()]).Size(40, 40).Shrink(0).Label("NewsNext")
			ui.Column(c).Grow(1).MinWidth(0).Gap(4).Children(func() {
				ui.Text(c, "NewsNext").FontSize(settingsTextSize(c, 14)).FontWeight(600).TextColor(settingsInk(c, settingsInkTextPrimary)).SingleLine()
				ui.Text(c, settingsText("appTagline")).FontSize(settingsTextSize(c, 12)).TextColor(settingsInk(c, settingsInkTextFaint)).FillWidth().Wrap()
			})
			version := settingsText("developmentBuild")
			if value := mygo.App.Version(); value != "" {
				version = "v" + value
			}
			ui.Text(c, version).FontSize(settingsTextSize(c, 11)).TextColor(settingsInk(c, settingsInkTextFaint)).Background(settingsInk(c, settingsInkControl)).Padding(3, 6).Radius(8).Shrink(0).Label(settingsText("appVersion") + ": " + version)
		})
		ui.Divider(c).Background(settingsInk(c, settingsInkControl))
		ui.Row(c).FillWidth().Padding(10, 12).Gap(4).Children(func() {
			ui.Text(c, settingsText("developedBy")).FontSize(settingsTextSize(c, 12)).TextColor(settingsInk(c, settingsInkTextFaint))
			ui.Text(c, "ourongxing").FontSize(settingsTextSize(c, 12)).TextColor(settingsInk(c, settingsInkTextSecondary))
		})
		ui.Divider(c).Background(settingsInk(c, settingsInkControl))
		ui.Column(c).FillWidth().Padding(12).Gap(8).Children(func() {
			ui.Text(c, "Copyright © 2026 ourongxing").FontSize(settingsTextSize(c, 12)).TextColor(settingsInk(c, settingsInkTextSecondary))
			ui.Text(c, settingsText("licenseNotice")).FontSize(settingsTextSize(c, 12)).TextColor(settingsInk(c, settingsInkTextFaint)).FillWidth().Wrap()
			ui.Row(c).Gap(8).Children(func() {
				for _, link := range []struct{ label, url string }{
					{settingsText("website"), "https://newsnext.app/"},
					{settingsText("support"), "https://newsnext.app/support"},
					{"MPL-2.0", "https://www.mozilla.org/MPL/2.0/"},
				} {
					if settingsAction(c, link.label).Height(24).Padding(0, 8).Clicked() {
						c.OpenURL(link.url)
					}
				}
			})
		})
	})
	if s.app.updatesAvailable {
		settingsHeading(c, "updates")
		settingsGroup(c, func() {
			settingsRow(c, "checkForUpdates", "", func() {
				if settingsAction(c, settingsText("checkForUpdates")).Label(settingsText("aboutMenu") + ": " + settingsText("checkForUpdates")).Clicked() {
					s.app.checkUpdates()
				}
			})
			settingsToggle(c, "automaticChecks", "", s.app.updatesAutomatic, false, s.app.setAutomaticUpdateChecks)
		})
	}
}
