package main

import (
	"fmt"
	"runtime"
	"slices"
	"strings"
	"time"

	"github.com/egoist/mygo/i18n"
	"github.com/egoist/mygo/ui"
	"newsnext/desktop/src/locales"
)

const settingsBaseFontSize float32 = 14

func settingsText(key string) string { return locales.Catalog.Format(i18n.Locale(), key, nil) }
func settingsInk(c *ui.Context, alpha float32) ui.Color {
	return settingsInkForTheme(c.Theme(), alpha)
}

func settingsTextSize(c *ui.Context, size float32) float32 {
	return c.Theme().Rem(size / settingsBaseFontSize)
}

func settingsIcon(path string) *ui.SVG {
	return ui.MustParseSVG([]byte(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">` + path + `</svg>`))
}

var settingsTabs = [...]settingsTab{
	{id: "general", icon: settingsIcon(`<path d="m9 3-.8 2.4-2.5.5-2 3.4 1.7 1.9-.1 2.8L3.7 16l2 3.4 2.5.5L9 22h4l.8-2.1 2.5-.5 2-3.4-1.6-2 .1-2.8 1.7-1.9-2-3.4-2.5-.5L13 3Z" transform="translate(1 -1)"/><circle cx="12" cy="11.5" r="3"/>`)},
	{id: "appearance", icon: settingsIcon(`<circle cx="12" cy="12" r="9"/><path d="M12 3v18a9 9 0 0 0 0-18Z" fill="currentColor"/>`)},
	{id: "shortcuts", icon: settingsIcon(`<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M7 9h.01M12 9h.01M17 9h.01M7 12h.01M12 12h.01M17 12h.01M8 15h8"/>`)},
	{id: "sources", icon: settingsIcon(`<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>`)},
	{id: "connections", icon: settingsIcon(`<path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2"/>`)},
	{id: "data", icon: settingsIcon(`<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 4 18 4 18 0V5M3 12c0 4 18 4 18 0"/>`)},
	{id: "about", icon: settingsHelpIcon},
}

func (s *nativeSettings) view(c *ui.Context) {
	theme := s.app.settingsTheme(c.Theme().Dark)
	c.SetTheme(theme)
	tab := max(0, slices.IndexFunc(settingsTabs[:], func(tab settingsTab) bool { return tab.id == s.app.settingsTab }))
	ui.Row(c.Key("settings")).Fill().Background(theme.Background).Children(func() {
		ui.Column(c.Key("settings-sidebar")).Width(200).Shrink(0).FillHeight().Background(settingsInk(c, .018)).Children(func() {
			ui.Box(c).FillWidth().Height(max(48, c.TitleBar().Height)).DragWindow()
			navigation := ui.TabsBase(c, &tab, len(settingsTabs))
			navigation.List.FillWidth().Grow(1).MinHeight(0).FocusGroup(ui.Vertical).Label(settingsText("settingsTitle")).Children(func() {
				ui.Column(c).Fill().Padding(2, 10, 16).Gap(3).Children(func() {
					ui.Text(c, settingsText("settingsTitle")).FontSize(settingsTextSize(c, 12)).FontWeight(500).TextColor(settingsInk(c, .4)).Padding(10, 8, 8)
					for i, entry := range settingsTabs {
						b := navigation.Tab(i).FillWidth().Height(34).Padding(0, 10).Radius(10).Border(0, ui.Transparent).Background(ui.Transparent).FocusRing(false).Label(settingsText(entry.id))
						fill, ink := settingsInk(c, 0), settingsInk(c, .58)
						if i == tab {
							fill, ink = theme.Accent.Alpha(.1), theme.Accent
						}
						if b.Hovered() || b.FocusVisible() {
							fill, ink = settingsInk(c, .065), settingsInk(c, .95)
							if i == tab {
								fill = theme.Accent.Alpha(.15)
							}
						}
						fill = b.AnimateColor("background", fill, settingsControlTransition)
						ink = b.AnimateColor("foreground", ink, settingsControlTransition)
						b.Background(fill).TextColor(ink).Draw(func(p *ui.Painter, r ui.Rect) {
							if i == tab {
								settingsGlassSurface(p, r, 10, .075)
							}
						}).DrawOver(func(p *ui.Painter, r ui.Rect) {
							if b.FocusVisible() {
								settingsControlFocus(p, r, 10)
							}
						}).Children(func() {
							ui.Row(c).Fill().Gap(9).Children(func() {
								ui.Icon(c, entry.icon).Size(14, 14).Shrink(0)
								ui.Text(c, settingsText(entry.id)).FontSize(settingsTextSize(c, 13)).FontWeight(500).SingleLine().Grow(1).MinWidth(0)
							})
						})
					}
				})
			})
		})
		ui.Box(c).Width(1).FillHeight().Background(settingsInk(c, .055))
		ui.Column(c.Key("settings-detail")).Grow(1).MinWidth(0).FillHeight().Children(func() {
			ui.Row(c).FillWidth().Height(max(64, c.TitleBar().Height)).Padding(0, max(20, c.TitleBar().Right+8), 0, 20).DragWindow().Children(func() {
				ui.Text(c, settingsText(settingsTabs[tab].id)).FontSize(settingsTextSize(c, 20)).FontWeight(600).TextColor(settingsInk(c, .9)).Grow(1).SingleLine()
			})
			ui.Scroll(c.Key(settingsTabs[tab].id)).FillWidth().Grow(1).MinHeight(0).Padding(8, 20, 20).TrackScroll(&s.scroll[tab]).Children(func() {
				if settingsTabs[tab].id == "about" {
					s.aboutView(c)
					return
				}
				if s.error != "" {
					ui.Text(c, s.error).FillWidth().Wrap().FontSize(settingsTextSize(c, 13)).TextColor(theme.Danger).Padding(0, 0, 10).Role(ui.RoleStatus)
					if settingsAction(c, settingsText("retry")).Disabled(s.busy).Clicked() {
						if s.app.backendState == "failed" {
							s.app.startBackend()
						} else {
							s.app.startSettingsSession()
						}
					}
				}
				if !s.loaded {
					ui.Text(c, settingsText("loadingSettings")).FontSize(settingsTextSize(c, 13)).TextColor(settingsInk(c, .4))
					return
				}
				ui.Column(c).FillWidth().Disabled(s.busy || s.rpc.backend == "").DimDisabled(s.rpc.backend == "").Children(func() {
					switch settingsTabs[tab].id {
					case "general":
						s.generalView(c)
					case "appearance":
						s.appearanceView(c)
					case "shortcuts":
						s.shortcutsView(c)
					case "sources":
						s.sourcesView(c)
					case "connections":
						s.connectionsView(c)
					case "data":
						s.dataView(c)
					}
				})
			})
		})
	})
	if s.app.settingsTab != settingsTabs[tab].id {
		s.app.settingsTab = settingsTabs[tab].id
		s.recording = ""
	}
	if settingsTabs[tab].id != "shortcuts" {
		s.recording = ""
	}
	if c.Shortcut(0, ui.KeyEscape) {
		if s.recording != "" {
			s.recording = ""
		} else {
			s.app.settingsWindow.Close()
		}
	}
}
func settingsInkForTheme(t *ui.Theme, alpha float32) ui.Color {
	if t.Dark {
		return ui.RGBA(255, 255, 255, alpha)
	}
	return t.Text.Alpha(alpha)
}
func settingsHeading(c *ui.Context, key string) {
	ui.Text(c, settingsText(key)).FontSize(settingsTextSize(c, 12)).FontWeight(500).TextColor(settingsInk(c, .4)).Padding(14, 10, 6)
}
func settingsGroup(c *ui.Context, body func()) {
	ui.Column(c).FillWidth().Radius(14).Background(settingsInk(c, .025)).Children(body)
}

var settingsHelpIcon = settingsIcon(`<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7h.01"/>`)
var settingsResetIcon = settingsIcon(`<path d="M3 12a9 9 0 1 0 9-9c-2.52 0-4.93 1-6.74 2.74L3 8M3 3v5h5"/>`)

func settingsHelp(c *ui.Context, description string) {
	const (
		iconSize     = 14
		triggerSize  = 24
		panelWidth   = 288
		panelInset   = 10
		overlapInset = panelInset + iconSize/2 - triggerSize/2
	)
	anchor := ui.Box(c.Key("help")).Size(triggerSize, triggerSize).Shrink(0).Center()
	if description == "" {
		return
	}
	text := settingsText(description)
	anchor.Description(text).Children(func() {
		ui.Icon(c, settingsHelpIcon).Size(iconSize, iconSize).TextColor(settingsInk(c, .4))
	})
	ui.TooltipBase(c, anchor, func(panel ui.Element) {
		fill, shadowAlpha := c.Theme().Background, float32(.04)
		if c.Theme().Dark {
			fill = fill.Mix(c.Theme().Text, .055)
			shadowAlpha = .1
		}
		windowWidth, _ := c.Size()
		// Keep the panel's icon centered on the trigger, including at window edges.
		expandLeft := anchor.Bounds().X-overlapInset+panelWidth > windowWidth-4
		if expandLeft {
			panel.AttachTo(anchor, ui.AnchorEnd, ui.AnchorEnd).MarginStart(overlapInset)
		} else {
			panel.AttachTo(anchor, ui.AnchorStart, ui.AnchorStart).MarginStart(-overlapInset)
		}
		panel.Width(panelWidth).Padding(8, panelInset).Radius(12).Background(fill).
			Shadow(0, 1, 6, 0, ui.RGBA(0, 0, 0, shadowAlpha)).Draw(func(p *ui.Painter, r ui.Rect) {
			settingsGlassSurface(p, r, 12, .09)
		}).Children(func() {
			row := ui.Row(c).FillWidth().Gap(6)
			if expandLeft {
				row.Reverse()
			}
			row.Children(func() {
				ui.Icon(c, settingsHelpIcon).Size(iconSize, iconSize).Shrink(0).TextColor(settingsInk(c, .4))
				ui.Text(c, text).Grow(1).MinWidth(0).Wrap().FontSize(settingsTextSize(c, 12)).TextColor(settingsInk(c, .78))
			})
		})
	})
}

func settingsRow(c *ui.Context, key, description string, control func()) {
	ui.Row(c.Key(key)).FillWidth().MinHeight(52).Padding(10, 12).Gap(10).Children(func() {
		ui.Text(c, settingsText(key)).FontSize(settingsTextSize(c, 14)).FontWeight(500).TextColor(settingsInk(c, .88)).SingleLine().Grow(1).MinWidth(0)
		settingsHelp(c, description)
		control()
	})
}
func settingsAction(c *ui.Context, label string) ui.Element {
	b := ui.Button(c, label).Height(26).Padding(0, 10).FontSize(settingsTextSize(c, 12)).FontWeight(500).Radius(13).Border(0, ui.Transparent).FocusRing(false)
	return settingsButtonSurface(c, b, true)
}
func settingsSegments(c *ui.Context, key string, values, labels []string, selected string, change func(string)) {
	ui.Row(c.Key(key)).Padding(3).Radius(15).Background(settingsInk(c, .035)).Role(ui.RoleRadioGroup).Children(func() {
		for i, value := range values {
			b := ui.Button(c.Key(value), labels[i]).Height(24).MinWidth(26).Padding(0, 8).FontSize(settingsTextSize(c, 12)).Radius(12).Border(0, ui.Transparent).Background(ui.Transparent).FocusRing(false).Role(ui.RoleRadio).Checked(value == selected).Label(labels[i])
			fill, ink := settingsInk(c, 0), settingsInk(c, .46)
			if value == selected {
				fill, ink = c.Theme().Accent.Alpha(.14), c.Theme().Accent
			}
			if b.Hovered() || b.FocusVisible() {
				if value != selected {
					fill = settingsInk(c, .06)
				}
				ink = settingsInk(c, .95)
			}
			fill = b.AnimateColor("background", fill, settingsControlTransition)
			ink = b.AnimateColor("foreground", ink, settingsControlTransition)
			b.Background(fill).TextColor(ink).Draw(func(p *ui.Painter, r ui.Rect) {
				if value == selected {
					settingsGlassSurface(p, r, r.H/2, .09)
				}
			}).DrawOver(func(p *ui.Painter, r ui.Rect) {
				if b.FocusVisible() {
					settingsControlFocus(p, r, r.H/2)
				}
			})
			if b.Clicked() && value != selected {
				change(value)
			}
		}
	})
}

type settingsChoice struct {
	value, label string
	disabled     bool
}

func settingsPicker(c *ui.Context, key, current string, options []settingsChoice, change func(string)) {
	theme := c.Theme()
	selected := current
	pick := ui.SelectBase(c.Key(key), &selected)
	label := current
	for _, option := range options {
		if option.value == current {
			label = option.label
		}
	}
	pick.Trigger.Width(180).Height(26).Padding(0, 10).Gap(6).Radius(13).Border(0, ui.Transparent).FocusRing(false).Label(settingsText(key))
	settingsButtonSurface(c, pick.Trigger, true).Children(func() {
		ui.Text(c, label).FontSize(settingsTextSize(c, 12)).SingleLine().Grow(1).MinWidth(0)
		ui.Box(c).Size(theme.Space(2.5), theme.Space(2.5)).Shrink(0).Draw(func(p *ui.Painter, r ui.Rect) {
			var path ui.Path
			path.MoveTo(r.X+r.W*.1, r.Y+r.H*.3).LineTo(r.X+r.W*.5, r.Y+r.H*.7).LineTo(r.X+r.W*.9, r.Y+r.H*.3)
			p.StrokePath(&path, 1.5, settingsInk(c, .46))
		})
	})
	pick.Popup(func(panel ui.Element) {
		panel.MaxHeight(260).Padding(4).Radius(12).Background(c.Theme().Background).Border(1, settingsInk(c, .08))
		for _, option := range options {
			item := pick.Item(option.value).Height(28).Padding(0, 8).Radius(8).Disabled(option.disabled)
			if item.Highlighted() {
				item.Background(settingsInk(c, .065))
			}
			item.Children(func() {
				ui.Text(c, option.label).FontSize(settingsTextSize(c, 13)).SingleLine().Grow(1).MinWidth(0)
				if option.value == current {
					ui.Text(c, "✓").FontSize(settingsTextSize(c, 12)).TextColor(c.Theme().Accent)
				}
			})
		}
	})
	if pick.Trigger.Changed() {
		change(selected)
	}
}
func settingsToggle(c *ui.Context, key, description string, value bool, disabled bool, change func(bool)) {
	settingsRow(c, key, description, func() {
		b := ui.Button(c, "").Size(40, 28).Shrink(0).Background(ui.Transparent).Border(0, ui.Transparent).Radius(14).FocusRing(false).Disabled(disabled).Role(ui.RoleSwitch).Label(settingsText(key)).Checked(value)
		target := float32(0)
		fill := settingsInk(c, .09)
		if value {
			target = 1
			fill = c.Theme().Accent.Alpha(.85)
		}
		fill = b.AnimateColor("fill", fill, settingsControlTransition)
		x := b.Spring("checked", target, ui.SpringOptions{Duration: 280 * time.Millisecond, Bounce: .15})
		b.Draw(func(p *ui.Painter, r ui.Rect) {
			track := ui.Rect{X: r.X + (r.W-32)/2, Y: r.Y + (r.H-18)/2, W: 32, H: 18}
			p.Fill(track, fill, 9)
			p.Stroke(track, settingsInk(c, .1), 9, .75)
			thumb := ui.Rect{X: track.X + 2 + 14*x, Y: track.Y + 2, W: 14, H: 14}
			p.Fill(thumb, ui.RGBA(255, 255, 255, .96), 7)
			if !p.Theme().Dark {
				settingsGlassSurface(p, thumb, 7, .09)
			}
			if b.FocusVisible() {
				settingsControlFocus(p, r, 14)
			}
		})
		if b.Clicked() {
			change(!value)
		}
	})
}
func settingsField(c *ui.Context, key string, value *string) ui.Element {
	field := ui.TextInputBase(c.Key(key), value).Height(28).Padding(4, 10).Radius(14).Background(settingsInk(c, .045)).Border(0, ui.Transparent).FontSize(settingsTextSize(c, 13)).TextColor(settingsInk(c, .8)).FocusRing(false).Label(settingsText(key))
	return field.DrawOver(func(p *ui.Painter, r ui.Rect) {
		if field.Focused() {
			settingsControlFocus(p, r, 14)
		}
	})
}
func (s *nativeSettings) generalView(c *ui.Context) {
	p := s.snapshot.Settings
	settingsGroup(c, func() {
		settingsRow(c, "language", "languageDescription", func() {
			settingsPicker(c, "language", p.Appearance.Locale, []settingsChoice{
				{"system", settingsText("system"), false},
				{"zh-CN", "简体中文", false},
				{"zh-TW", "繁體中文", false},
				{"en", "English", false},
			}, func(v string) { s.patch("appearance", "localePreference", v) })
		})
	})
	settingsHeading(c, "startup")
	settingsGroup(c, func() {
		settingsToggle(c, "openAtLogin", "", s.app.openAtLogin, false, func(enabled bool) {
			s.startupResult(s.app.setOpenAtLogin(enabled))
		})
		settingsRow(c, "silentStart", "silentStartDescription", func() {
			settingsPicker(c, "silentStart", s.app.startup.SilentStart, []settingsChoice{
				{"off", settingsText("silentStartOff"), false},
				{"login", settingsText("silentStartAtLogin"), false},
				{"always", settingsText("silentStartAlways"), false},
			}, func(value string) { s.startupResult(s.app.setSilentStart(value)) })
		})
		if s.startupError != "" {
			ui.Text(c, s.startupError).FillWidth().Wrap().FontSize(settingsTextSize(c, 12)).TextColor(c.Theme().Danger).Padding(0, 12, 10).Role(ui.RoleStatus)
		}
	})
	settingsHeading(c, "applicationBehavior")
	settingsGroup(c, func() {
		settingsRow(c, "linkOpening", "linkOpeningShiftHint", func() {
			settingsSegments(c, "links", []string{"peek", "system"}, []string{settingsText("linkOpeningPeek"), settingsText("linkOpeningSystem")}, p.General.LinkOpening, func(v string) { s.patch("general", "linkOpening", v) })
		})
		settingsRow(c, "boardDefault", "", func() {
			options := []settingsChoice{{"", settingsText("boardLastOpened"), false}}
			for _, id := range s.snapshot.Data.BoardOrder {
				options = append(options, settingsChoice{id, s.snapshot.Data.Boards[id].Name, false})
			}
			current := ""
			if p.General.DefaultBoard != nil {
				current = *p.General.DefaultBoard
			}
			settingsPicker(c, "boardDefault", current, options, func(v string) {
				var value any = v
				if v == "" {
					value = nil
				}
				s.patch("general", "defaultBoardId", value)
			})
		})
	})
}
func (s *nativeSettings) shortcutsView(c *ui.Context) {
	ui.Text(c, settingsText("keyboardShortcutsDescription")).FontSize(settingsTextSize(c, 12)).TextColor(settingsInk(c, .42)).FillWidth().Wrap().Padding(0, 12, 10)
	settingsGroup(c, func() {
		for _, shortcut := range []struct{ id, defaultValue string }{{"search", "Mod+K"}, {"toggleNextLayer", "Space"}} {
			id := shortcut.id
			ui.Row(c.Key(id)).Height(38).FillWidth().Padding(0, 12).Gap(8).Children(func() {
				ui.Text(c, settingsText(id)).FontSize(settingsTextSize(c, 13)).TextColor(settingsInk(c, .78)).Grow(1).MinWidth(0)
				value := s.snapshot.Settings.Shortcuts[id]
				label := settingsText("notSet")
				if value != nil {
					label = settingsShortcutLabel(*value)
				}
				if s.recording == id {
					label = settingsText("recordingShortcut")
				}
				b := settingsAction(c, label).MinWidth(92).MaxWidth(200).Label(settingsText(id))
				b.HandleInput(func(event ui.InputEvent) bool { return s.captureShortcut(id, event) })
				if s.recording == id {
					b.Background(c.Theme().Accent.Alpha(.14)).TextColor(c.Theme().Accent)
					if !b.Focused() {
						s.recording = ""
					}
				}
				if b.Clicked() {
					s.recording = id
					b.Focus()
				}
				reset := ui.ButtonBase(c).Size(24, 24).Padding(0).Radius(12).Border(0, ui.Transparent).FocusRing(false).
					Label(settingsText("resetShortcutLabel")).Tooltip(settingsText("resetShortcutLabel")).Disabled(value != nil && *value == shortcut.defaultValue)
				settingsButtonSurface(c, reset, false).Children(func() {
					ui.Icon(c, settingsResetIcon).Size(14, 14)
				})
				if reset.Clicked() {
					s.patch("shortcuts", id, shortcut.defaultValue)
				}
			})
		}
	})
}
func (s *nativeSettings) captureShortcut(id string, event ui.InputEvent) bool {
	if s.recording != id || event.Kind != ui.InputKeyDown {
		return false
	}
	if event.Key == ui.KeyEscape {
		s.recording = ""
		return true
	}
	if event.Key == ui.KeyBackspace || event.Key == ui.KeyDelete {
		s.patch("shortcuts", id, nil)
		s.recording = ""
		return true
	}
	chord := settingsChord(event.Key, event.Mods)
	if chord == "" {
		return true
	}
	if chord == "ArrowLeft" || chord == "ArrowRight" {
		s.error = settingsText("shortcutInUse")
		s.recording = ""
		return true
	}
	for other, value := range s.snapshot.Settings.Shortcuts {
		if other != id && value != nil && *value == chord {
			s.error = settingsText("shortcutInUse")
			s.recording = ""
			return true
		}
	}
	s.patch("shortcuts", id, chord)
	s.recording = ""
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

func (a *desktopApp) settingsTheme(dark bool) *ui.Theme {
	theme := ui.LightTheme()
	if dark {
		theme = ui.DarkTheme()
		theme.Warning = ui.Hex("#efad82")
		theme.Danger = ui.Hex("#fecaca")
		theme.Background = ui.Hex("#14171b")
	} else {
		theme.Text = ui.Hex("#18242b")
		theme.Warning = ui.Hex("#8c5700")
		theme.Background = ui.Hex("#f5f7f8")
	}
	theme.Accent = ui.Hex(appIcon(a.selectedIconColor()).Hex)
	theme.AccentText = ui.RGBA(255, 255, 255, 1)
	theme.FontSize = settingsBaseFontSize
	if a.settings != nil {
		appearance := a.settings.snapshot.Settings.Appearance
		theme.Font = appearance.Font
		if appearance.FontSize > 0 {
			theme.FontSize *= float32(appearance.FontSize) / 16
		}
	}
	theme.Radius = 12
	theme.Spacing = 4
	theme.Surface = settingsInkForTheme(theme, .05)
	theme.SurfaceHover = settingsInkForTheme(theme, .07)
	theme.SurfacePressed = settingsInkForTheme(theme, .12)
	theme.AccentHover = theme.Accent
	theme.AccentPressed = theme.Accent
	theme.Focus = theme.Accent.Alpha(.6)
	theme.Selection = theme.Accent.Alpha(.25)
	return theme
}
