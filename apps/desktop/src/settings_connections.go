package main

import (
	"context"
	"fmt"
	"newsnext/desktop/src/locales"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/egoist/mygo/ui"
)

func (s *nativeSettings) connectionsView(c *ui.Context) {
	settingsHeading(c, "webAccess")
	settingsGroup(c, func() {
		settingsToggle(c, "webAccessEnabled", "webAccessEnabledDescription", s.web.Enabled, s.web.Readonly, func(v bool) { s.updateWeb(settingsObject{"enabled": v}) })
		if s.web.Enabled {
			s.address(c, s.web.LocalAddress)
			description := "lanAccessDescription"
			if s.web.HostManaged {
				description = "lanAccessManaged"
			}
			settingsToggle(c, "lanAccess", description, s.web.LAN, s.web.Readonly || s.web.HostManaged, func(v bool) { s.updateWeb(settingsObject{"lanAccess": v}) })
			if s.web.LAN {
				for _, address := range s.web.Addresses {
					s.address(c, address)
				}
			}
			settingsToggle(c, "webRequirePassword", "", s.web.RequirePassword || s.pendingPassword, s.web.Readonly, func(v bool) {
				if v && !s.web.HasPassword {
					s.pendingPassword = true
				} else if s.pendingPassword && !s.web.RequirePassword {
					s.pendingPassword = false
				} else {
					s.updateWeb(settingsObject{"requirePassword": v})
				}
			})
			if s.web.RequirePassword || s.pendingPassword {
				ui.Column(c).FillWidth().Padding(0, 12, 12).Gap(6).Children(func() {
					key := "webPassword"
					if s.web.HasPassword {
						key = "webNewPassword"
					}
					ui.Text(c, settingsText(key)).FontSize(11)
					field := settingsField(c, "webPassword", &s.password).Password().FillWidth().Disabled(s.web.Readonly)
					ui.Text(c, settingsText("webPasswordEnableDescription")).FontSize(10).TextColor(settingsInk(c, .4)).Wrap().FillWidth()
					key = "webSetPassword"
					if s.web.HasPassword {
						key = "webChangePassword"
					}
					length := utf8.RuneCountInString(s.password)
					valid := length >= 8 && length <= 256 && !s.web.Readonly
					if settingsAction(c, settingsText(key)).Disabled(!valid).Clicked() || field.Submitted() && valid {
						s.updateWeb(settingsObject{"requirePassword": true, "password": s.password})
					}
				})
			}
		}
		description := "webPortDescription"
		if s.web.PortManaged {
			description = "webPortManaged"
		}
		settingsRow(c, "webPort", description, func() {
			input := settingsField(c, "webPort", &s.port).Width(72).Disabled(s.web.PortManaged || s.web.Readonly)
			if input.Changed() {
				s.checkPort()
			}
			port, err := strconv.Atoi(s.port)
			valid := err == nil && port == s.checkedPort && s.portAvailable && port != s.web.Port && !s.web.PortManaged && !s.web.Readonly
			if settingsAction(c, settingsText("webApplyPort")).Disabled(!valid).Clicked() || input.Submitted() && valid {
				s.updateWeb(settingsObject{"port": port})
			}
		})
		if s.portStatus != "" {
			ui.Text(c, settingsText(s.portStatus)).FontSize(10).TextColor(settingsInk(c, .5)).Padding(0, 12, 10)
		}
	})
	settingsHeading(c, "browsers")
	settingsGroup(c, func() {
		if len(s.browsers.Browsers) == 0 {
			ui.Text(c, settingsText("noConnectedBrowsers")).FontSize(11).TextColor(settingsInk(c, .4)).FillWidth().Padding(12)
		} else {
			settingsRow(c, "usingBrowser", "", func() {
				options := []settingsChoice{}
				for _, browser := range s.browsers.Browsers {
					label := browser.Browser
					if len(label) > 0 {
						label = strings.ToUpper(label[:1]) + label[1:]
					}
					duplicates := 0
					for _, b := range s.browsers.Browsers {
						if b.Browser == browser.Browser {
							duplicates++
						}
					}
					if duplicates > 1 {
						label += " · " + browser.ID[:min(8, len(browser.ID))]
					}
					if !browser.Connected {
						label += " · " + settingsText("browserDisconnected")
					}
					options = append(options, settingsChoice{browser.ID, label, !browser.Connected})
				}
				ui.Box(c).Disabled(s.browsers.Readonly).Children(func() {
					settingsPicker(c, "usingBrowser", s.browsers.Selected, options, func(v string) {
						var next settingsBrowsers
						s.run(func(ctx context.Context, rpc settingsRPC) error {
							return rpc.call(ctx, "app.selectBrowser", settingsObject{"browserId": v}, &next)
						}, func() { s.browsers = next })
					})
				})
			})
		}
	})
	ui.Box(c).FillWidth().Height(14)
	settingsGroup(c, func() {
		settingsRow(c, "commandLineTool", "commandLineHelp", func() {
			label := settingsText("installCLI")
			if s.app.settingsInstalling {
				label = settingsText("installing")
			}
			if settingsAction(c, label).Disabled(s.app.settingsInstalling).Clicked() {
				s.app.installCLI()
			}
		})
		if s.app.settingsInstallPath != "" {
			ui.Text(c, locales.Installed(s.app.settingsInstallPath)).FontSize(10).TextColor(settingsInk(c, .5)).Wrap().FillWidth().Padding(0, 12, 12)
		}
		if s.app.settingsMessage != "" {
			ui.Text(c, s.app.settingsMessage).FontSize(10).TextColor(c.Theme().Danger).Wrap().FillWidth().Padding(0, 12, 12)
		}
	})
}
func (s *nativeSettings) address(c *ui.Context, address string) {
	ui.Row(c.Key(address)).FillWidth().Padding(0, 12, 6).Children(func() {
		b := ui.ButtonBase(c).Height(24).Padding(0).Background(ui.Transparent).TextColor(c.Theme().Accent).Label(settingsText("copyWebAddress") + ": " + address)
		b.Children(func() { ui.Text(c, address).FontSize(10).SingleLine() })
		if b.Clicked() {
			c.Services().WriteClipboard(address)
			s.notice = settingsText("webAddressCopied")
		}
	})
}
func (s *nativeSettings) updateWeb(patch settingsObject) {
	input := settingsObject{"enabled": s.web.Enabled, "lanAccess": s.web.LAN, "requirePassword": s.web.RequirePassword}
	for key, value := range patch {
		input[key] = value
	}
	var result settingsWebAccess
	s.run(func(ctx context.Context, rpc settingsRPC) error {
		return rpc.call(ctx, "app.updateWebAccess", input, &result)
	}, func() {
		portChanged := s.web.Port != result.Port
		s.web = result
		s.password = ""
		s.pendingPassword = false
		s.port = fmt.Sprint(result.Port)
		s.portStatus = ""
		if portChanged {
			s.app.startSettingsSession()
		}
	})
}
func (s *nativeSettings) checkPort() {
	if s.portCancel != nil {
		s.portCancel()
		s.portCancel = nil
	}
	if s.portTimer != nil {
		s.portTimer.Stop()
	}
	s.portSequence++
	sequence := s.portSequence
	s.checkedPort = 0
	s.portAvailable = false
	s.portStatus = ""
	port, err := strconv.Atoi(s.port)
	if err != nil || port < 1 || port > 65535 || port == s.web.Port {
		return
	}
	s.portStatus = "webPortChecking"
	ctx, cancel := context.WithCancel(s.ctx)
	s.portCancel = cancel
	rpc := s.rpc
	s.portTimer = time.AfterFunc(300*time.Millisecond, func() {
		var check struct {
			Available bool   `json:"available"`
			Reason    string `json:"reason"`
		}
		err := rpc.call(ctx, "app.checkWebPort", settingsObject{"port": port}, &check)
		settingsMain(func() {
			if ctx.Err() != nil || s.portSequence != sequence {
				return
			}
			s.checkedPort, s.portAvailable = port, err == nil && check.Available
			switch {
			case err != nil:
				s.portStatus = "webPortCheckFailed"
			case check.Available:
				s.portStatus = "webPortAvailable"
			case check.Reason == "inUse":
				s.portStatus = "webPortInUse"
			case check.Reason == "permissionDenied":
				s.portStatus = "webPortDenied"
			default:
				s.portStatus = "webPortUnavailable"
			}
			s.app.invalidateSettings()
		})
	})
}
