package app

import (
	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	"newsnext/desktop/internal/app/locales"
)

func (settings *nativeSettings) developerView() {
	settingsGroup(func() {
		installed := func() bool { return settings.app.cliInstallation.Get().path != "" }
		settingsRowWithHelp("commandLineTool", func() string {
			if path := settings.app.cliInstallation.Get().path; path != "" {
				return locales.Installed(path)
			}
			return settingsText("commandLineHelp")
		}, func() {
			ui.Show(installed, func() {
				ui.Text(locales.CliInstalled()).Style(s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextMuted))).Role(ui.RoleStatus)
			}, func() {
				settingsAction(func() string {
					if settings.app.cliInstallation.Get().installing {
						return settingsText("installing")
					}
					return settingsText("installCLI")
				}).Disabled(func() bool { return settings.app.cliInstallation.Get().installing }).OnClick(func() { settings.app.installCLI() })
			})
		})
		settingsStatus(func() string { return settings.app.cliInstallation.Get().message }, true)
		settingsRow("consoleTitle", "consoleHelp", func() {
			settingsAction(settingsText("open")).OnClick(settings.app.showConsole)
		})
		settingsRow("logs", "", func() {
			settingsAction(settingsText("open")).OnClick(func() {
				go settings.openFolder(mygo.App.Path(mygo.PathLogs))
			})
		})
	})
	settingsHeading("networkProxy")
	settings.proxyView()
}
