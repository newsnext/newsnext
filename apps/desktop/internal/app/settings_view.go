package app

import (
	"fmt"
	"runtime"
	"strings"

	"github.com/egoist/mygo/i18n"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	"newsnext/desktop/internal/app/locales"
	daemonprotocol "newsnext/server/protocol"
)

const (
	settingsBaseFontSize    float32 = 14
	settingsLightBackground         = "#e9e9eb"
	settingsDarkBackground          = "#14171b"
)

func settingsText(key string) string {
	return i18n.Say(func(locale string) string { return locales.Catalog.Format(locale, key, nil) })
}

func settingsTextSize(size float32) func() float32 {
	c := ui.Current()
	return func() float32 { return c.Theme().Rem(size / settingsBaseFontSize) }
}

func settingsIcon(path string) *ui.SVG {
	return ui.MustParseSVG([]byte(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">` + path + `</svg>`))
}

var settingsBrowserIcon = settingsIcon(`<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18M6 6.5h.01M9 6.5h.01"/>`)

var settingsTabs = [...]settingsTab{
	{id: "general", icon: settingsIcon(`<path d="M10 2.5h4l.7 2.3 1.8 1 2.4-.5 2 3.4-1.7 1.9v2.8l1.7 1.9-2 3.4-2.4-.5-1.8 1-.7 2.3h-4l-.7-2.3-1.8-1-2.4.5-2-3.4 1.7-1.9v-2.8L3.1 8.7l2-3.4 2.4.5 1.8-1Z"/><circle cx="12" cy="12" r="3.3"/>`)},
	{id: "appearance", icon: settingsIcon(`<path d="M12 2.5a9.5 9.5 0 0 0 0 19c1.9 0 2.4-1.6 1.5-3.1-1.1-1.9.1-3.9 2.3-3.9H18c2.1 0 3.5-1.6 3.5-3.7C21.5 6.2 17 2.5 12 2.5Z"/><g fill="currentColor" stroke="none"><circle cx="6.8" cy="12" r="1.5"/><circle cx="9.1" cy="7.6" r="1.5"/><circle cx="14" cy="6.9" r="1.5"/><circle cx="17.5" cy="10.3" r="1.5"/></g>`)},
	{id: "shortcuts", icon: settingsIcon(`<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M7 9h.01M12 9h.01M17 9h.01M7 12h.01M12 12h.01M17 12h.01M8 15h8"/>`)},
	{id: "blocking", icon: settingsIcon(`<circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/>`)},

	{id: "webAccess", groupStart: true, icon: settingsIcon(`<path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2"/>`)},
	{id: "browser", icon: settingsBrowserIcon},
	{id: "data", icon: settingsIcon(`<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 4 18 4 18 0V5M3 12c0 4 18 4 18 0"/>`)},
	{id: "developer", icon: settingsIcon(`<rect x="2" y="4" width="20" height="16" rx="3"/><path d="m6 9 3 3-3 3m6 0h5"/>`)},

	{id: "about", groupStart: true, icon: settingsHelpIcon},
}

func (settings *nativeSettings) view() {
	c := ui.Current()
	type appearance struct {
		font string
		size int
		icon string
	}
	ui.Watch(func() appearance {
		value := settings.app.settingsSnapshot.Get().Settings.Appearance
		return appearance{value.FontFamily, value.FontSize, settings.iconColor.Get()}
	}, func(value, _ appearance) {
		light := settingsTheme(false, value.icon, value.font, value.size)
		light.Text = s.Hex("#242328")
		c.SetThemes(light, settingsTheme(true, value.icon, value.font, value.size))
	})
	ui.Watch(settings.tab.Get, func(tab, previous int) {
		settings.app.settingsTab = settingsTabs[tab].id
		if tab != previous && settingsTabs[previous].id == "data" {
			settings.cancelStorageLoad()
			settings.storage.manage.Set(false)
			settings.storage.rules.Set(false)
			settings.storage.source.Set("")
			settings.storage.feedback.Set("")
		}
		if tab != previous || settingsTabs[tab].id != "shortcuts" {
			settings.recording.Set("")
		}
	})
	ui.Watch(func() nativeRPC {
		if settingsTabs[settings.tab.Get()].id == "data" && settings.app.settingsLoaded.Get() {
			return settings.rpc.Get()
		}
		return nativeRPC{}
	}, func(rpc, _ nativeRPC) {
		if rpc.backend != "" {
			settings.loadStorage()
		}
	})
	settings.storage.summary = ui.NewMemo(settings.storage.summarize)
	ui.Shortcut(0, ui.KeyEscape, func() {
		if settings.recording.Peek() != "" {
			settings.recording.Set("")
		} else if settings.storage.manage.Peek() {
			settings.storage.back()
		} else if settings.storage.rules.Peek() {
			settings.storage.rules.Set(false)
		} else if settings.app.settingsWindow != nil {
			settings.app.settingsWindow.Close()
		}
	})
	c.Root().Style(s.Background(s.Transparent))
	settings.layout()
}

func (settings *nativeSettings) layout() {
	c := ui.Current()
	titleBar := c.TitleBar()
	vibrant := c.Vibrancy()
	background := func() s.Color {
		color := s.Hex(settingsLightBackground)
		if c.Theme().Dark {
			color = c.Theme().Background
		}
		if vibrant.Get() && !c.Preferences().ReduceTransparency {
			return color.Alpha(.5)
		}
		return color
	}
	ui.Row().Style(s.Width(s.Fill), s.Height(s.Fill), s.Background(background)).Children(func() {
		ui.Column().Style(s.MinWidth(208), s.MaxWidth(260), s.NoShrink(true), s.Height(s.Fill)).Children(settings.sidebar)
		ui.Column().Style(s.Grow(1), s.MinWidth(0), s.Height(s.Fill)).Children(func() {
			ui.Show(settings.storage.manage, func() {
				ui.Row().Style(s.Width(s.Fill), s.Height(func() float32 { return max(64, titleBar.Get().Height) }),
					s.Padding(0, settingsPageInset), s.PaddingRight(func() float32 { return max(settingsPageInset, titleBar.Get().Right+uiInsetPanel) })).DragWindow().Children(func() {
					settingsAction(func() string {
						if settings.storage.source.Get() != "" {
							return settingsText("storageBackSources")
						}
						return settingsText("storageBack")
					}).OnClick(settings.storage.back)
					ui.Box().Style(s.Width(settingsRowInset))
					ui.Text(func() string {
						if id := settings.storage.source.Get(); id != "" {
							if p := settings.storage.preview.Get(); p != nil {
								return p.title(id)
							}
							return id
						}
						return settingsText("storageManage")
					}).Style(s.FontSize(settingsTextSize(20)), s.FontWeight(600), s.TextColor(settingsInk(settingsInkTextPrimary)), s.Grow(1), s.SingleLine(true))
				})
			}, func() {
				ui.Box().Style(s.Width(s.Fill), s.Height(func() float32 { return max(32, titleBar.Get().Bottom) })).DragWindow()
			})
			ui.DynamicOn(settings.tab.Get, func(tab int) {
				type storagePath struct {
					manage bool
					source string
				}
				ui.DynamicOn(func() storagePath {
					return storagePath{settings.storage.manage.Get(), settings.storage.source.Get()}
				}, func(path storagePath) {
					scroll := ui.ScrollView().Style(s.Width(s.Fill), s.Grow(1), s.MinHeight(0), s.Padding(uiInsetShell, settingsPageInset, settingsPageInset))
					scroll.ScrollbarStyle(ui.ScrollbarStyle{
						TrackWidth: settingsRowInset, ThumbWidth: uiSpacing,
						Thumb: s.Palette.Text.Alpha(settingsInkTrack), Hover: s.Palette.Text.Alpha(settingsInkTextFaint), Active: s.Palette.Text.Alpha(settingsInkTextMuted),
					})
					if !path.manage {
						scroll.TrackScroll(settings.scroll[tab])
					} else if path.source == "" {
						scroll.TrackScroll(settings.storage.sourceScroll)
					}
					scroll.Children(func() { settings.detail(settingsTabs[tab].id, path.manage) })
					if path.manage {
						settings.storageFooter()
					}
				})
			})
		})
	})
}

func (settings *nativeSettings) sidebar() {
	const rowHeight, rowGap float32 = 34, uiSpacing
	const inset, radius = uiInsetReading, uiRadiusPopup
	c := ui.Current()
	const groupGap float32 = 3 * uiSpacing
	var positions [len(settingsTabs)]float32
	var y float32
	for i, entry := range settingsTabs {
		if entry.groupStart {
			y += groupGap
		}
		positions[i] = y
		y += rowHeight + rowGap
	}
	settings.sidebarHeader(y - rowGap + 2*uiInsetShell)
	navigation := ui.TabsBase(settings.tab)
	offset := ui.Spring(func() float32 { return positions[settings.tab.Get()] }, settingsSelectionTransition)
	list := navigation.List.Style(s.Width(s.Fill), s.Grow(1), s.MinHeight(0), s.Direction(s.Vertical),
		s.Padding(uiInsetShell, inset), s.Gap(rowGap)).FocusGroup(ui.Vertical).Label(settingsText("settingsTitle"))
	list.Children(func() {
		for i, entry := range settingsTabs {
			if entry.groupStart {
				ui.Box().Style(s.Height(groupGap - rowGap))
			}
			ink := func() s.Color {
				coverage := settingsSelectionCoverage(positions[i], rowHeight, offset.Get(), rowHeight)
				theme := c.Theme()
				return settingsInkForTheme(theme, settingsInkTextMuted).Mix(settingsInkForTheme(theme, settingsInkTextPrimary), coverage)
			}
			b := navigation.Tab().Style(s.Width(s.Fill), s.Height(rowHeight), s.Padding(0, settingsRowInset), s.Radius(radius),
				s.BorderWidth(0), s.Background(s.Transparent), s.TextColor(ink)).FocusRing(false).Label(settingsText(entry.id))
			b.DrawOver(func(p *ui.Painter, r ui.Rect) {
				if b.FocusVisible() {
					settingsControlFocus(p, r, radius)
				}
			}).Children(func() {
				ui.Row().Style(s.Width(s.Fill), s.Height(s.Fill), s.Gap(uiInsetPanel)).Children(func() {
					ui.Icon(entry.icon).Style(s.Width(18), s.Height(18), s.NoShrink(true))
					settingsLabel(settingsText(entry.id)).Style(s.TextColor(ink), s.SingleLine(true), s.Grow(1), s.MinWidth(0))
				})
			})
		}
	})
	list.Draw(func(p *ui.Painter, r ui.Rect) {
		selection := ui.Rect{X: r.X + inset, Y: r.Y + uiInsetShell + offset.Peek(), W: r.W - 2*inset, H: rowHeight}
		p.Fill(selection, settingsInkForTheme(p.Theme(), settingsInkHover), radius)
	})
	ui.Effect(func() { offset.Get(); list.Repaint() })
}

func (settings *nativeSettings) sidebarHeader(listHeight float32) {
	c := ui.Current()
	window, bar := c.Size(), c.TitleBar()
	const iconSize, compactIconSize = 56, 32
	top := func() float32 {
		controls := bar.Get()
		available := window.Get().Height - listHeight
		if controls.Left > 0 {
			return max(40, min(controls.Bottom+settingsPageInset, available-compactIconSize))
		}
		return max(40, min(controls.Bottom+uiInsetPanel, available))
	}
	// Keep all tabs reachable even if the compact app icon no longer fits.
	const spacing = 2*settingsRowInset + uiSpacing
	settings.expandedSidebar = ui.NewMemo(func() bool {
		return window.Get().Height-top()-listHeight >= iconSize+spacing+c.Theme().Rem(3)
	})
	icon := func(size float32) ui.Element {
		return ui.Image(func() ui.ImageSource { return settingsIconBitmaps[settings.iconColor.Get()] }).
			Style(s.Width(size), s.Height(size), s.Radius(size/4), s.Shadow(s.BoxShadow{Y: 1, Blur: 3, Color: s.RGBA(0, 0, 0, .14)}))
	}
	ui.Column().Style(s.Width(s.Fill), s.Padding(0, uiInsetReading+settingsRowInset), s.PaddingTop(top)).DragWindow().Children(func() {
		ui.Show(settings.expandedSidebar, func() {
			icon(iconSize).Style(s.MarginBottom(settingsRowInset))
			settingsIdentity().Style(s.MarginBottom(settingsRowInset))
		}, func() {
			ui.Show(func() bool { return window.Get().Height-top()-listHeight >= compactIconSize }, func() {
				icon(compactIconSize)
			})
		})
	})
}

func settingsIdentity() ui.Element {
	identity := ui.Column().Style(s.Width(s.Fill), s.Gap(uiSpacing))
	identity.Children(func() {
		ui.Text("NewsNext").Style(s.FontSize(settingsTextSize(16)), s.FontWeight(600), s.TextColor(settingsInk(settingsInkTextPrimary)), s.SingleLine(true))
		ui.Text(settingsText("appTagline")).Style(s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextMuted)), s.Width(s.Fill))
	})
	return identity
}

func (settings *nativeSettings) detail(tab string, manage bool) {
	if tab == "browser" {
		settings.browserView()
		return
	}
	if tab == "about" {
		settings.aboutView()
		return
	}
	ui.Show(func() bool { return settings.error.Get() != "" }, func() {
		ui.Text(settings.error).Style(s.Width(s.Fill), s.FontSize(settingsTextSize(13)), s.TextColor(s.Palette.Danger), s.Padding(0, 0, uiInsetPanel)).Role(ui.RoleStatus)
		settingsAction(settingsText("retry")).Disabled(settings.busy).OnClick(func() {
			if settings.app.backendState == "failed" {
				settings.app.startBackend()
			} else {
				settings.app.startSettingsSession()
			}
		})
	})
	ui.Show(func() bool { return !settings.app.settingsLoaded.Get() }, func() {
		ui.Text(settingsText("loadingSettings")).Style(s.FontSize(settingsTextSize(13)), s.TextColor(settingsInk(settingsInkTextFaint)))
	})
	ui.Show(settings.app.settingsLoaded, func() {
		ui.Column().Style(s.Width(s.Fill), s.Opacity(func() float32 {
			if settings.rpc.Get().backend != "" {
				return 1
			}
			return .5
		})).Disabled(func() bool { return settings.busy.Get() || settings.rpc.Get().backend == "" }).DimDisabled(false).Children(func() {
			switch tab {
			case "general":
				settings.generalView()
			case "appearance":
				settings.appearanceView()
			case "shortcuts":
				settings.shortcutsView()
			case "blocking":
				settings.blockingView()
			case "webAccess":
				settings.webAccessView()
			case "developer":
				settings.developerView()
			case "data":
				if manage {
					settings.storageDetail()
				} else {
					settings.dataView()
				}
			}
		})
	})
	if tab == "general" {
		settings.notificationsView()
	}
}

func settingsHeadingStyle() s.Attr {
	return s.Of(s.FontSize(settingsTextSize(12)), s.FontWeight(600), s.LetterSpacing(.8), s.TextColor(settingsInk(settingsInkTextMuted)))
}

func settingsHeading(key string) {
	settingsLabel(settingsText(key)).Style(settingsHeadingStyle(), s.Padding(uiInsetReading, settingsRowInset, uiInsetPanel))
}

func settingsHeadingWithHelp(key, description string) ui.Element {
	return settingsLabelWithHelp(key, func() string { return settingsText(description) }, settingsHeadingStyle()).
		Style(s.Padding(0, settingsRowInset, uiSpacing))
}

func settingsLabelWithHelp(key string, help func() string, style ...s.Attr) ui.Element {
	row := ui.Row().Style(s.Gap(uiSpacing), s.Align(s.Center))
	row.Children(func() {
		title := settingsLabel(settingsText(key)).Style(style...)
		settingsHelpAfter(help, &title)
	})
	return row
}

func settingsGroup(body func()) {
	fill := s.LightDark(s.RGBA(255, 255, 255, .5), s.RGBA(255, 255, 255, settingsInkEdge))
	ui.Column().Style(s.Width(s.Fill), s.Radius(settingsGroupRadius), s.Background(fill)).Children(body)
}

var settingsHelpIcon = settingsIcon(`<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7h.01"/>`)
var settingsResetIcon = settingsIcon(`<path d="M3 12a9 9 0 1 0 9-9c-2.52 0-4.93 1-6.74 2.74L3 8M3 3v5h5"/>`)

func settingsHelp(text func() string) {
	settingsHelpAfter(text, nil)
}

func settingsHelpAfter(text func() string, title *ui.Element) {
	settingsHelpPanel(text, title, "")
}

func settingsHelpPanel(text func() string, title *ui.Element, key string) {
	demo := key == "rememberBoardScrollPosition" || key == "timelineScrollAnchoring"
	const (
		iconSize, triggerSize, panelWidth, panelInset = 14, 24, 288, uiInsetPanel
		iconCenter                                    = panelInset + iconSize/2
		edgeMargin                                    = uiSpacing
		placementGap                                  = 6 // MyGo TooltipBase layer offset
	)
	c := ui.Current()
	ui.Box().Style(s.Width(triggerSize), s.Height(triggerSize), s.NoShrink(true)).Children(func() {
		ui.Show(func() bool { return text() != "" }, func() {
			anchor := ui.Box().Style(s.Width(s.Fill), s.Height(s.Fill), s.Align(s.Center), s.Justify(s.Center))
			anchor.Children(func() {
				ui.Icon(settingsHelpIcon).Style(s.Width(iconSize), s.Height(iconSize), s.TextColor(settingsInk(settingsInkTextFaint)))
			})
			ui.TooltipBase(anchor, text, func(panel ui.Element) {
				size := panel.Size()
				window := c.Size()
				above := func() bool {
					trigger := anchor.LayoutBounds()
					return trigger.Y+trigger.H/2-iconCenter+size.Get().Height > window.Get().Height-edgeMargin
				}
				bottomOverflow := func() float32 {
					trigger := anchor.LayoutBounds()
					return max(0, trigger.Y+trigger.H/2+iconCenter+edgeMargin-window.Get().Height)
				}
				if demo {
					panel.Style(s.Direction(s.Vertical), s.Reverse(above), s.Gap(uiInsetPanel))
				}
				horizontal := func() (width float32, left bool) {
					const minWidth = 120
					center := anchor.LayoutBounds().Center().X
					rightSpace := window.Get().Width - edgeMargin - center + iconCenter
					if rightSpace >= panelWidth {
						return panelWidth, false
					}
					leftSpace := center + iconCenter - edgeMargin
					if title != nil {
						name := title.LayoutBounds()
						leftSpace = center + iconCenter - name.X - name.W - uiInsetPanel
					}
					// An icon directly beside a heading has no room on its left.
					if leftSpace < minWidth && rightSpace >= minWidth {
						return rightSpace, false
					}
					return min(panelWidth, max(minWidth, leftSpace)), true
				}
				expandLeft := func() bool { _, left := horizontal(); return left }
				// The tooltip layer places its panel above or below the icon. Move the
				// painted panel so its copy of the icon covers the trigger.
				panel.Style(s.Width(func() float32 { width, _ := horizontal(); return width }), s.Dynamic(func() s.Attr {
					if above() {
						return s.Padding(panelInset, panelInset, panelInset+bottomOverflow(), panelInset)
					}
					return s.Padding(panelInset)
				}), s.Radius(uiRadiusPopup),
					s.Dynamic(func() s.Attr {
						theme := c.Theme()
						fill, alpha := theme.Background, float32(.04)
						if theme.Dark {
							fill = fill.Mix(theme.Text, .055)
							alpha = .1
						}
						return s.Of(s.Background(fill), s.Shadow(s.BoxShadow{Y: 1, Blur: 6, Color: s.RGBA(0, 0, 0, alpha)}))
					}), s.Dynamic(func() s.Attr {
						trigger := anchor.LayoutBounds()
						panelSize := size.Get()
						// Size is published after layout. Never paint the unpositioned
						// tooltip at the layer's default location for that first frame.
						if panelSize.Width == 0 || panelSize.Height == 0 {
							return s.Opacity(0)
						}
						viewport := window.Get()
						centerX := trigger.X + trigger.W/2
						x := centerX - iconCenter
						if expandLeft() {
							x = centerX - panelSize.Width + iconCenter
						}
						layerX := max(edgeMargin, min(centerX-panelSize.Width/2, viewport.Width-edgeMargin-panelSize.Width))
						y := trigger.Y + trigger.H/2 - iconCenter
						if above() {
							y = trigger.Y + trigger.H/2 + iconCenter - panelSize.Height
						}
						layerY := trigger.Y - placementGap - panelSize.Height
						if panel.AttachedPlacement().Side == ui.SideBottom {
							layerY = trigger.Y + trigger.H + placementGap
						}
						return s.Translate(x-layerX, y-layerY)
					})).Draw(func(p *ui.Painter, r ui.Rect) {
					settingsGlassFill(p, r, uiRadiusPopup)
					settingsGlassRim(p, r, uiRadiusPopup, .09)
				})
				ui.Row().Style(s.Width(s.Fill), s.Gap(uiInsetPanel), s.Reverse(expandLeft)).Children(func() {
					// Keep the icon on the line nearest the trigger.
					ui.Icon(settingsHelpIcon).Style(s.Width(iconSize), s.Height(iconSize), s.NoShrink(true), s.Dynamic(func() s.Attr {
						if above() {
							return s.Of(s.AlignSelf(s.End), s.Translate(0, bottomOverflow()))
						}
						return s.AlignSelf(s.Start)
					}), s.TextColor(settingsInk(settingsInkTextFaint)))
					ui.Text(text).Style(s.Grow(1), s.MinWidth(0), s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextBody)))
				})
				if demo {
					settingsScrollDemo(key)
				}
			})
		})
	})
}

func settingsRow(key, description string, control func()) {
	settingsRowWithHelp(key, func() string {
		if description == "" {
			return ""
		}
		return settingsText(description)
	}, control)
}

func settingsRowWithHelp(key string, description func() string, control func()) {
	settingsRowBase().Key(key).Children(func() {
		settingsLabel(settingsText(key)).Style(s.SingleLine(true), s.Grow(1), s.MinWidth(0))
		settingsHelpPanel(description, nil, key)
		control()
	})
}

func settingsAction[V ui.StringValue](label V) ui.Element {
	b := ui.Button(label).Style(s.Height(settingsControlHeight), s.Padding(0, settingsControlInset), s.FontSize(settingsTextSize(12)), s.FontWeight(500), s.Radius(settingsControlRadius), s.BorderWidth(0)).FocusRing(false)
	return settingsButtonSurface(b, true)
}

func (settings *nativeSettings) generalView() {
	settingsGroup(func() {
		settingsRow("language", "languageDescription", func() {
			settingsPicker("language", func() string { return settings.app.settingsSnapshot.Get().Settings.Appearance.LocalePreference }, func() []settingsChoice {
				return []settingsChoice{{"system", settingsText("system"), false}, {"zh-CN", "简体中文", false}, {"zh-TW", "繁體中文", false}, {"en", "English", false}}
			}, func(v string) { settings.patch("appearance", "localePreference", v) })
		})
	})
	settingsHeading("startup")
	settingsGroup(func() {
		settingsToggle("openAtLogin", "", func() bool { return settings.startup.Get().login }, nil, func(enabled bool) {
			settings.startupResult(settings.app.setOpenAtLogin(enabled))
		})
		settingsRow("silentStart", "silentStartDescription", func() {
			settingsPicker("silentStart", func() string { return settings.startup.Get().silent }, func() []settingsChoice {
				return []settingsChoice{{"off", settingsText("silentStartOff"), false}, {"login", settingsText("silentStartAtLogin"), false}, {"always", settingsText("silentStartAlways"), false}}
			}, func(v string) { settings.startupResult(settings.app.setSilentStart(v)) })
		})
		settingsStatus(settings.startupError.Get, true)
	})
	settingsHeading("applicationBehavior")
	settingsGroup(func() {
		settingsRow("boardDefault", "", func() {
			settingsPicker("boardDefault", func() string {
				if current := settings.app.settingsSnapshot.Get().Settings.General.DefaultBoard; current != nil {
					return *current
				}
				return ""
			}, func() []settingsChoice {
				data := settings.app.settingsSnapshot.Get().Data
				options := []settingsChoice{{"", settingsText("boardLastOpened"), false}}
				for _, id := range data.BoardOrder {
					options = append(options, settingsChoice{id, data.Boards[id].Name, false})
				}
				return options
			}, func(v string) {
				var value any = v
				if v == "" {
					value = nil
				}
				settings.patch("general", "defaultBoardId", value)
			})
		})
	})
	settingsHeading("scrolling")
	appearance := func() daemonprotocol.AppearanceSettings {
		return settings.app.settingsSnapshot.Get().Settings.Appearance
	}
	settingsGroup(func() {
		settingsToggle("rememberBoardScrollPosition", "rememberBoardScrollPositionDescription", func() bool { return appearance().RememberBoardScrollPosition }, nil, func(enabled bool) {
			settings.patch("appearance", "rememberBoardScrollPosition", enabled)
		})
		settingsToggle("timelineScrollAnchoring", "timelineScrollAnchoringDescription", func() bool { return appearance().TimelineScrollAnchoring }, nil, func(enabled bool) {
			settings.patch("appearance", "timelineScrollAnchoring", enabled)
		})
	})
}

func settingsStatus(text func() string, danger bool) {
	color := settingsInk(settingsInkTextMuted)
	ui.Show(func() bool { return text() != "" }, func() {
		foreground := s.TextColor(color)
		if danger {
			foreground = s.TextColor(s.Palette.Danger)
		}
		ui.Text(text).Style(s.Width(s.Fill), s.FontSize(settingsTextSize(12)), foreground, s.Padding(0, settingsRowInset, settingsRowInset)).Role(ui.RoleStatus)
	})
}

func (settings *nativeSettings) shortcutsView() {
	settingsHeadingWithHelp("shortcuts", "keyboardShortcutsDescription")
	settingsGroup(func() {
		for _, shortcut := range []struct{ id, defaultValue string }{{"search", "Mod+K"}, {"toggleNextLayer", "Space"}} {
			id := shortcut.id
			ui.Row().Key(id).Style(s.Height(38), s.Width(s.Fill), s.Padding(0, settingsRowInset), s.Gap(uiInsetPanel)).Children(func() {
				ui.Text(settingsText(id)).Style(s.FontSize(settingsTextSize(13)), s.TextColor(settingsInk(settingsInkTextBody)), s.Grow(1), s.MinWidth(0))
				value := func() *string { return settings.app.settingsSnapshot.Get().Settings.Shortcuts[id] }
				b := settingsAction(func() string {
					if settings.recording.Get() == id {
						return settingsText("recordingShortcut")
					}
					if shortcut := value(); shortcut != nil {
						return settingsShortcutLabel(*shortcut)
					}
					return settingsText("notSet")
				}).Style(s.MinWidth(92), s.MaxWidth(200)).Label(settingsText(id))
				b.Style(s.Dynamic(func() s.Attr {
					if settings.recording.Get() == id {
						return s.Of(s.Background(s.Palette.Accent.Alpha(.14)), s.TextColor(s.Palette.Accent))
					}
					return s.Attr{}
				})).OnKey(func(event ui.KeyEvent) bool { return settings.captureShortcut(id, event) }).
					OnFocus(func(on bool) {
						if !on && settings.recording.Peek() == id {
							settings.recording.Set("")
						}
					}).OnClick(func() { b.Focus(); settings.recording.Set(id) })
				reset := ui.ButtonBase().Style(s.Width(24), s.Height(24), s.Padding(0), s.Radius(12), s.BorderWidth(0)).FocusRing(false).
					Label(settingsText("resetShortcutLabel")).Tooltip(settingsText("resetShortcutLabel")).Disabled(func() bool {
					shortcutValue := value()
					return shortcutValue != nil && *shortcutValue == shortcut.defaultValue
				}).OnClick(func() { settings.patch("shortcuts", id, shortcut.defaultValue) })
				settingsButtonSurface(reset, false).Children(func() { ui.Icon(settingsResetIcon).Style(s.Width(14), s.Height(14)) })
			})
		}
	})
}

func (settings *nativeSettings) captureShortcut(id string, event ui.KeyEvent) bool {
	if settings.recording.Peek() != id {
		return false
	}
	switch event.Key {
	case ui.KeyEscape:
		settings.recording.Set("")
		return true
	case ui.KeyBackspace, ui.KeyDelete:
		settings.patch("shortcuts", id, nil)
		settings.recording.Set("")
		return true
	}
	chord := settingsChord(event.Key, event.Mods)
	if chord == "" {
		return true
	}
	settings.recording.Set("")
	for other, value := range settings.app.settingsSnapshot.Peek().Settings.Shortcuts {
		if other != id && value != nil && *value == chord {
			settings.error.Set(settingsText("shortcutInUse"))
			return true
		}
	}
	if chord == "ArrowLeft" || chord == "ArrowRight" {
		settings.error.Set(settingsText("shortcutInUse"))
		return true
	}
	settings.patch("shortcuts", id, chord)
	return true
}

func settingsChord(key ui.Key, mods ui.Modifiers) string {
	name := ""
	switch {
	case key >= ui.KeyA && key <= ui.KeyZ:
		name = string(rune('A' + key - ui.KeyA))
	case key >= ui.Key0 && key <= ui.Key9:
		name = string(rune('0' + key - ui.Key0))
	case key >= ui.KeyF1 && key <= ui.KeyF12:
		name = fmt.Sprintf("F%d", key-ui.KeyF1+1)
	default:
		name = map[ui.Key]string{ui.KeySpace: "Space", ui.KeyEnter: "Enter", ui.KeyTab: "Tab", ui.KeyLeft: "ArrowLeft", ui.KeyRight: "ArrowRight", ui.KeyUp: "ArrowUp", ui.KeyDown: "ArrowDown", ui.KeyHome: "Home", ui.KeyEnd: "End", ui.KeyPageUp: "PageUp", ui.KeyPageDown: "PageDown", ui.KeyMinus: "-", ui.KeyEqual: "=", ui.KeyComma: ",", ui.KeyPeriod: ".", ui.KeySlash: "/", ui.KeySemicolon: ";", ui.KeyQuote: "'", ui.KeyBracketLeft: "[", ui.KeyBracketRight: "]", ui.KeyBackslash: "\\", ui.KeyBackquote: "`"}[key]
	}
	if name == "" {
		return ""
	}
	parts := []string{}
	if mods&ui.Cmd != 0 {
		parts = append(parts, "Mod")
		mods &^= ui.Cmd
	}
	if mods&ui.Ctrl != 0 {
		parts = append(parts, "Control")
	}
	if mods&ui.Super != 0 {
		parts = append(parts, "Meta")
	}
	if mods&ui.Alt != 0 {
		parts = append(parts, "Alt")
	}
	if mods&ui.Shift != 0 {
		parts = append(parts, "Shift")
	}
	return strings.Join(append(parts, name), "+")
}

func settingsShortcutLabel(value string) string {
	mod := "Ctrl"
	if runtime.GOOS == "darwin" {
		mod = "⌘"
	}
	parts := strings.Split(value, "+")
	for i, part := range parts {
		if part == "Mod" {
			parts[i] = mod
		}
		if part == "ArrowLeft" {
			parts[i] = "←"
		}
		if part == "ArrowRight" {
			parts[i] = "→"
		}
		if part == "ArrowUp" {
			parts[i] = "↑"
		}
		if part == "ArrowDown" {
			parts[i] = "↓"
		}
	}
	return strings.Join(parts, " + ")
}

func settingsTheme(dark bool, icon, font string, size int) *ui.Theme {
	theme := ui.LightTheme()
	if dark {
		theme = ui.DarkTheme()
		theme.Danger = s.Hex("#fecaca")
		theme.Background = s.Hex(settingsDarkBackground)
	} else {
		theme.Text = s.Hex("#18242b")
		theme.Background = s.Hex("#f5f7f8")
	}
	theme.Accent = s.Hex(appIcon(icon).Hex)
	theme.AccentText = s.RGBA(255, 255, 255, 1)
	theme.Font = font
	theme.FontSize = settingsBaseFontSize
	if size > 0 {
		theme.FontSize *= float32(size) / 16
	}
	theme.Radius = 12
	theme.Spacing = 4
	theme.Surface = settingsInkForTheme(theme, settingsInkControl)
	theme.SurfaceHover = settingsInkForTheme(theme, settingsInkHover)
	theme.SurfacePressed = settingsInkForTheme(theme, settingsInkPressed)
	theme.AccentHover = theme.Accent
	theme.AccentPressed = theme.Accent
	theme.Focus = theme.Accent.Alpha(.6)
	theme.Selection = theme.Accent.Alpha(.25)
	return theme
}
