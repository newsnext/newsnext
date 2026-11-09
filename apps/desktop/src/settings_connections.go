package main

import (
	"context"
	"fmt"
	"newsnext/desktop/src/locales"
	"strconv"
	"time"
	"unicode/utf8"

	"github.com/egoist/mygo/ui"
)

func (s *nativeSettings) connectionsView(c *ui.Context) {
	settingsHeading(c, "webAccess")
	session := s.app.connections
	var web webAccessSettings
	if session != nil {
		web = session.web
	}
	webAvailable := s.app.backendState == "ready" && session != nil && session.webLoaded
	ui.Box(c).FillWidth().Disabled(!webAvailable || session != nil && session.webBusy).Children(func() {
		settingsGroup(c, func() {
			settingsToggle(c, "webAccessEnabled", "webAccessEnabledDescription", web.Enabled, web.Readonly, func(v bool) { s.updateWeb(settingsObject{"enabled": v}) })
			if web.Enabled {
				s.address(c, web.LocalAddress)
				description := "lanAccessDescription"
				if web.HostManaged {
					description = "lanAccessManaged"
				}
				settingsToggle(c, "lanAccess", description, web.LAN, web.Readonly || web.HostManaged, func(v bool) { s.updateWeb(settingsObject{"lanAccess": v}) })
				if web.LAN {
					for _, address := range web.Addresses {
						s.address(c, address)
					}
				}
				settingsToggle(c, "webRequirePassword", "", web.RequirePassword || s.pendingPassword, web.Readonly, func(v bool) {
					if v && !web.HasPassword {
						s.pendingPassword = true
					} else if s.pendingPassword && !web.RequirePassword {
						s.pendingPassword = false
					} else {
						s.updateWeb(settingsObject{"requirePassword": v})
					}
				})
				if web.RequirePassword || s.pendingPassword {
					ui.Column(c).FillWidth().Padding(0, 12, 12).Gap(6).Children(func() {
						key := "webPassword"
						if web.HasPassword {
							key = "webNewPassword"
						}
						ui.Text(c, settingsText(key)).FontSize(settingsTextSize(c, 11))
						field := settingsField(c, "webPassword", &s.password).Password().FillWidth().Disabled(web.Readonly)
						ui.Text(c, settingsText("webPasswordEnableDescription")).FontSize(settingsTextSize(c, 10)).TextColor(settingsInk(c, .4)).Wrap().FillWidth()
						key = "webSetPassword"
						if web.HasPassword {
							key = "webChangePassword"
						}
						length := utf8.RuneCountInString(s.password)
						valid := length >= 8 && length <= 256 && !web.Readonly
						if settingsAction(c, settingsText(key)).Disabled(!valid).Clicked() || field.Submitted() && valid {
							s.updateWeb(settingsObject{"requirePassword": true, "password": s.password})
						}
					})
				}
			}
			description := "webPortDescription"
			if web.PortManaged {
				description = "webPortManaged"
			}
			settingsRow(c, "webPort", description, func() {
				input := settingsField(c, "webPort", &s.port).Width(72).Disabled(web.PortManaged || web.Readonly)
				if input.Changed() {
					s.checkPort()
				}
				port, err := strconv.Atoi(s.port)
				valid := err == nil && port == s.checkedPort && s.portAvailable && port != web.Port && !web.PortManaged && !web.Readonly
				if settingsAction(c, settingsText("webApplyPort")).Disabled(!valid).Clicked() || input.Submitted() && valid {
					s.updateWeb(settingsObject{"port": port})
				}
			})
			if s.portStatus != "" {
				ui.Text(c, settingsText(s.portStatus)).FontSize(settingsTextSize(c, 10)).TextColor(settingsInk(c, .5)).Padding(0, 12, 10)
			}
		})
	})
	if session != nil && session.webError != "" {
		ui.Text(c, session.webError).FontSize(settingsTextSize(c, 10)).TextColor(c.Theme().Danger).Wrap().FillWidth().Padding(0, 12, 12)
	}
	settingsHeading(c, "browsers")
	settingsGroup(c, func() {
		session := s.app.connections
		if session == nil || !session.browserLoaded {
			ui.Text(c, s.app.browserStatus()).FontSize(settingsTextSize(c, 11)).TextColor(settingsInk(c, .4)).FillWidth().Padding(12)
		} else if len(session.browsers.Browsers) == 0 {
			ui.Text(c, settingsText("noConnectedBrowsers")).FontSize(settingsTextSize(c, 11)).TextColor(settingsInk(c, .4)).FillWidth().Padding(12)
		} else {
			settingsRow(c, "usingBrowser", "", func() {
				options := []settingsChoice{}
				for _, browser := range session.browsers.Browsers {
					label := session.browsers.label(browser)
					if !browser.Connected {
						label += " · " + settingsText("browserDisconnected")
					}
					options = append(options, settingsChoice{browser.ID, label, !browser.Connected})
				}
				ui.Box(c).Disabled(session.browsers.Readonly || session.browserBusy).Children(func() {
					settingsPicker(c, "usingBrowser", session.browsers.Selected, options, s.app.selectBrowser)
				})
			})
		}
		if session != nil && session.browserError != "" {
			ui.Text(c, session.browserError).FontSize(settingsTextSize(c, 10)).TextColor(c.Theme().Danger).Wrap().FillWidth().Padding(0, 12, 12)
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
			ui.Text(c, locales.Installed(s.app.settingsInstallPath)).FontSize(settingsTextSize(c, 10)).TextColor(settingsInk(c, .5)).Wrap().FillWidth().Padding(0, 12, 12)
		}
		if s.app.settingsMessage != "" {
			ui.Text(c, s.app.settingsMessage).FontSize(settingsTextSize(c, 10)).TextColor(c.Theme().Danger).Wrap().FillWidth().Padding(0, 12, 12)
		}
	})
}
func (s *nativeSettings) address(c *ui.Context, address string) {
	ui.Row(c.Key(address)).FillWidth().Padding(0, 12, 6).Gap(8).Children(func() {
		b := ui.ButtonBase(c).Height(24).MinWidth(0).Padding(0).Background(ui.Transparent).TextColor(c.Theme().Accent).Label(settingsText("copyWebAddress") + ": " + address)
		copiedUntil := ui.Local(b, "copied-until", func() time.Time { return time.Time{} })
		b.Children(func() { ui.Text(c, address).FontSize(settingsTextSize(c, 10)).SingleLine() })
		if b.Clicked() {
			c.Services().WriteClipboard(address)
			*copiedUntil = c.Now().Add(2 * time.Second)
		}
		if remaining := copiedUntil.Sub(c.Now()); remaining > 0 {
			ui.Text(c, settingsText("webAddressCopied")).FontSize(settingsTextSize(c, 10)).TextColor(settingsInk(c, .5)).Shrink(0).Role(ui.RoleStatus)
			c.After(remaining)
		}
	})
}
func (s *nativeSettings) updateWeb(patch settingsObject) {
	if s.app.connections == nil || s.ctx == nil || s.ctx.Err() != nil || s.rpc.backend == "" {
		return
	}
	ctx := s.ctx
	port := s.app.connections.web.Port
	s.app.updateWebAccess(patch, func(result webAccessSettings) {
		if ctx == nil || ctx.Err() != nil || s.app.settings != s {
			return
		}
		portChanged := port != result.Port
		s.password = ""
		s.pendingPassword = false
		s.port = fmt.Sprint(result.Port)
		s.portStatus = ""
		if portChanged {
			s.app.startSettingsSession()
		}
	})
}

func (s *nativeSettings) receiveWeb(previous, next webAccessSettings) {
	if s.port == "" || s.port == fmt.Sprint(previous.Port) {
		s.port = fmt.Sprint(next.Port)
	}
}
func (s *nativeSettings) checkPort() {
	if s.ctx == nil || s.ctx.Err() != nil || s.rpc.backend == "" {
		return
	}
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
	if err != nil || port < 1 || port > 65535 || s.app.connections == nil || port == s.app.connections.web.Port {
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
