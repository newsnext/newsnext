package app

import (
	"context"
	"strconv"
	"strings"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	"github.com/skip2/go-qrcode"
	"newsnext/server/protocol"
)

type settingsConnections struct {
	web                         webAccessSettings
	webAvailable, webBusy       bool
	webError                    string
	browsers                    browserConnections
	browserLoaded, browserBusy  bool
	browserError, browserStatus string
}

type settingsPortResult struct {
	port      int
	available bool
	status    string
}

func (a *desktopApp) settingsConnections() settingsConnections {
	value := settingsConnections{browserStatus: a.browserStatus()}
	if session := a.connections; session != nil {
		value.web, value.webAvailable, value.webBusy, value.webError = session.web, a.backendState == "ready" && session.webLoaded, session.webBusy, session.webError
		value.browsers, value.browserLoaded, value.browserBusy, value.browserError = session.browsers, session.browserLoaded, session.browserBusy, session.browserError
	}
	return value
}

func (a *desktopApp) syncSettingsConnections() {
	if a.settings != nil {
		a.settings.connections.Set(a.settingsConnections())
	}
}

func (settings *nativeSettings) networkView() {
	connections := settings.connections.Get
	web := func() webAccessSettings { return connections().web }
	writable := func() bool { return connections().webAvailable && !connections().webBusy }
	settingsHeading("webAccess")
	ui.Box().Style(s.Width(s.Fill)).Disabled(func() bool { return !writable() }).Children(func() {
		settingsGroup(func() {
			settingsToggle("webAccessEnabled", "webAccessEnabledDescription", func() bool { return web().Enabled }, func() bool { return web().Readonly },
				func(v bool) { settings.updateWeb(settingsObject{"enabled": v}) })
			ui.Show(func() bool { return web().Enabled }, func() {
				ui.DynamicOn(func() string { return web().LocalAddress }, func(address string) { settings.address(address, nil) })
				ui.DynamicOn(func() bool { return web().HostManaged }, func(managed bool) {
					description := "lanAccessDescription"
					if managed {
						description = "lanAccessManaged"
					}
					settingsToggle("lanAccess", description, func() bool { return web().LAN }, func() bool { return web().Readonly || managed },
						func(v bool) { settings.updateWeb(settingsObject{"lanAccess": v}) })
				})
				ui.Show(func() bool { return web().LAN }, func() {
					qrAddress := ui.NewSignal("")
					ui.For(func() []string { return web().Addresses }, func(address string) string { return address }, func(address string) {
						settings.address(address, qrAddress)
					})
				})
			})
			settingsRowWithHelp("webPort", func() string {
				if web().PortManaged {
					return settingsText("webPortManaged")
				}
				return settingsText("webPortDescription")
			}, func() {
				valid := func() bool {
					candidate := settings.portResult.Get()
					port, err := strconv.Atoi(settings.port.Get())
					current := web()
					return writable() && err == nil && port == candidate.port && candidate.available && port != current.Port && !current.PortManaged && !current.Readonly
				}
				apply := func() {
					if ui.Untrack(valid) {
						settings.updateWeb(settingsObject{"port": settings.portResult.Peek().port})
					}
				}
				field := settingsField("webPort", settings.port).OnChange(settings.checkPort).OnSubmit(apply)
				field.Style(s.Width(72)).Disabled(func() bool { return web().PortManaged || web().Readonly })
				settingsAction(settingsText("webApplyPort")).Disabled(func() bool { return !valid() }).OnClick(apply)
			})
			settingsStatus(func() string {
				if status := settings.portResult.Get().status; status != "" {
					return settingsText(status)
				}
				return ""
			}, false)
		})
	})
	settingsStatus(func() string { return connections().webError }, true)
	settings.proxyView()
	settingsHeading("browsers")
	settingsGroup(func() {
		mode := func() int {
			state := connections()
			if !state.browserLoaded {
				return 0
			}
			if len(state.browsers.Browsers) == 0 {
				return 1
			}
			return 2
		}
		ui.DynamicOn(mode, func(mode int) {
			switch mode {
			case 0:
				ui.Text(func() string { return connections().browserStatus }).Style(s.FontSize(settingsTextSize(13)), s.TextColor(settingsInk(settingsInkTextFaint)), s.Width(s.Fill), s.Padding(12))
			case 1:
				ui.Text(settingsText("noConnectedBrowsers")).Style(s.FontSize(settingsTextSize(13)), s.TextColor(settingsInk(settingsInkTextFaint)), s.Width(s.Fill), s.Padding(12))
			case 2:
				settingsRow("usingBrowser", "", func() {
					ui.Box().Disabled(func() bool { state := connections(); return state.browsers.Readonly || state.browserBusy }).Children(func() {
						settingsPicker("usingBrowser", func() string { return connections().browsers.Selected }, func() []settingsChoice {
							browsers := connections().browsers
							options := make([]settingsChoice, 0, len(browsers.Browsers))
							for _, browser := range browsers.Browsers {
								label := browsers.label(browser)
								if !browser.Connected {
									label += " · " + settingsText("browserDisconnected")
								}
								options = append(options, settingsChoice{browser.ID, label, !browser.Connected})
							}
							return options
						}, settings.app.selectBrowser)
					})
				})
			}
		})
		settingsStatus(func() string { return connections().browserError }, true)
	})
}

func (settings *nativeSettings) address(address string, qrAddress *ui.Signal[string]) {
	if address == "" {
		return
	}
	c := ui.Current()
	copied := ui.NewSignal(false)
	var cancel func()
	ui.OnCleanup(func() {
		if cancel != nil {
			cancel()
		}
	})
	ui.Row().Style(s.Width(s.Fill), s.Gap(8), s.Padding(0, 12, 6)).Children(func() {
		b := ui.ButtonBase().Style(s.Height(24), s.MinWidth(0), s.Padding(0), s.Background(s.Transparent), s.TextColor(s.Palette.Accent)).
			Label(settingsText("copyWebAddress") + ": " + address)
		b.Children(func() { ui.Text(address).Style(s.FontSize(settingsTextSize(12)), s.SingleLine(true)) })
		b.OnClick(func() {
			c.WriteClipboard(address)
			copied.Set(true)
			if cancel != nil {
				cancel()
			}
			cancel = c.After(2*time.Second, func() { copied.Set(false); cancel = nil })
		})
		ui.Show(copied, func() {
			ui.Text(settingsText("webAddressCopied")).Style(s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextMuted)), s.NoShrink(true)).Role(ui.RoleStatus)
		})
		if qrAddress != nil {
			ui.Box().Style(s.Grow(1))
			settingsAction(func() string {
				if qrAddress.Get() == address {
					return settingsText("hideWebQRCode")
				}
				return settingsText("showWebQRCode")
			}).OnClick(func() {
				if qrAddress.Peek() == address {
					qrAddress.Set("")
				} else {
					qrAddress.Set(address)
				}
			})
		}
	})
	if qrAddress != nil {
		ui.Show(func() bool { return qrAddress.Get() == address }, func() {
			qr, err := qrcode.New(address, qrcode.Medium)
			if err != nil {
				settingsStatus(func() string { return settingsText("webQRCodeUnavailable") }, true)
				return
			}
			bitmap := ui.NewBitmap(qr.Image(-5)).Pixelated()
			width, height := bitmap.Size()
			ui.Row().Style(s.Width(s.Fill), s.Padding(0, 12, 8)).Children(func() {
				ui.Image(bitmap).Style(s.Width(width), s.Height(height), s.NoShrink(true)).
					Label(settingsText("showWebQRCode") + ": " + address)
			})
		})
	}
}
func (settings *nativeSettings) updateWeb(patch settingsObject) {
	if settings.app.connections == nil || settings.ctx == nil || settings.ctx.Err() != nil || settings.rpc.Peek().backend == "" {
		return
	}
	ctx := settings.ctx
	port := settings.app.connections.web.Port
	settings.app.updateWebAccess(patch, func(result webAccessSettings) {
		if ctx.Err() != nil || settings.app.settings != settings {
			return
		}
		portChanged := port != result.Port
		settings.port.Set(strconv.Itoa(result.Port))
		settings.portResult.Set(settingsPortResult{})
		if portChanged {
			settings.app.startSettingsSession()
		}
	})
}

func (settings *nativeSettings) receiveWeb(previous, next webAccessSettings) {
	if previous.Proxy != next.Proxy {
		mode := next.Proxy.Mode
		if mode == "" {
			mode = "environment"
		}
		settings.proxyMode.Set(mode)
		settings.proxyURL.Set(next.Proxy.URL)
	}
	if previous.Port == 0 || settings.port.Peek() == strconv.Itoa(previous.Port) {
		settings.port.Set(strconv.Itoa(next.Port))
		settings.portResult.Set(settingsPortResult{})
	}
}
func (settings *nativeSettings) checkPort() {
	if settings.ctx == nil || settings.ctx.Err() != nil || settings.rpc.Peek().backend == "" {
		return
	}
	if settings.portCancel != nil {
		settings.portCancel()
		settings.portCancel = nil
	}
	if settings.portTimer != nil {
		settings.portTimer.Stop()
	}
	settings.portSequence++
	sequence := settings.portSequence
	settings.portResult.Set(settingsPortResult{})
	port, err := strconv.Atoi(settings.port.Peek())
	if err != nil || port < 1 || port > 65535 || settings.app.connections == nil || port == settings.app.connections.web.Port {
		return
	}
	settings.portResult.Set(settingsPortResult{status: "webPortChecking"})
	ctx, cancel := context.WithCancel(settings.ctx)
	settings.portCancel = cancel
	rpc := settings.rpc.Peek()
	settings.portTimer = time.AfterFunc(300*time.Millisecond, func() {
		var check struct {
			Available bool   `json:"available"`
			Reason    string `json:"reason"`
		}
		err := rpc.call(ctx, "app.checkWebPort", settingsObject{"port": port}, &check)
		settingsMain(func() {
			if ctx.Err() != nil || settings.portSequence != sequence {
				return
			}
			result := settingsPortResult{port: port, available: err == nil && check.Available}
			switch {
			case err != nil:
				result.status = "webPortCheckFailed"
			case check.Available:
				result.status = "webPortAvailable"
			case check.Reason == "inUse":
				result.status = "webPortInUse"
			case check.Reason == "permissionDenied":
				result.status = "webPortDenied"
			default:
				result.status = "webPortUnavailable"
			}
			settings.portResult.Set(result)
		})
	})
}

func (settings *nativeSettings) proxyView() {
	state := settings.connections.Get
	draft := func() protocol.ProxySettings {
		p := protocol.ProxySettings{Mode: settings.proxyMode.Get()}
		if p.Mode == "manual" {
			p.URL = strings.TrimSpace(settings.proxyURL.Get())
		}
		return p
	}
	disabled := func() bool { return settings.busy.Get() || !state().webAvailable || state().web.Readonly }
	canSave := func() bool { p := draft(); return !disabled() && p.Valid() && p != state().web.Proxy }
	apply := func() {
		if !ui.Untrack(canSave) {
			return
		}
		p := ui.Untrack(draft)
		session := settings.app.connections
		var saved protocol.ProxySettings
		settings.run(func(ctx context.Context, rpc nativeRPC) error {
			return rpc.call(ctx, "app.updateProxy", p, &saved)
		}, func() {
			if session == nil || session != settings.app.connections {
				return
			}
			session.web.Proxy = saved
			settings.proxyURL.Set(saved.URL)
			settings.app.syncSettingsConnections()
		})
	}
	settingsHeading("networkProxy")
	ui.Box().Style(s.Width(s.Fill)).Disabled(disabled).Children(func() {
		settingsGroup(func() {
			settingsRow("proxyMode", "proxyHelp", func() {
				settingsSegments("proxyModes", []string{"environment", "direct", "manual"}, []string{settingsText("proxyEnvironment"), settingsText("proxyDirect"), settingsText("proxyManual")}, settings.proxyMode.Get, settings.proxyMode.Set)
				settingsAction(settingsText("apply")).Disabled(func() bool { return !canSave() }).OnClick(apply)
			})
			ui.Show(func() bool { return settings.proxyMode.Get() == "manual" }, func() {
				ui.Column().Style(s.Width(s.Fill), s.Gap(6), s.Padding(0, 12, 12)).Children(func() {
					settingsField("proxyAddress", settings.proxyURL).Placeholder("http://127.0.0.1:1080").OnSubmit(apply).Style(s.Width(s.Fill))
					settingsStatus(func() string {
						if settings.proxyURL.Get() != "" && !draft().Valid() {
							return settingsText("proxyInvalid")
						}
						return ""
					}, true)
				})
			})
		})
	})
}
