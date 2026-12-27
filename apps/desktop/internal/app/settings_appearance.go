package app

import (
	"fmt"
	"slices"
	"strings"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	"newsnext/desktop/internal/app/locales"
	daemonprotocol "newsnext/server/protocol"
)

var settingsIconBitmaps = func() map[string]*ui.Bitmap {
	images := map[string]*ui.Bitmap{}
	for _, icon := range appIcons {
		if bitmap, err := ui.DecodeBitmap(icon.PNG); err == nil {
			images[icon.ID] = bitmap
		}
	}
	return images
}()

func settingsFontSizeSlider(draft *ui.Signal[float64], current func() int, change func(int)) {
	dragging := false
	ui.Watch(current, func(size, _ int) {
		if !dragging {
			draft.Set(float64(size))
		}
	})
	label := func() string {
		if size := int(draft.Get()); size != 16 {
			return fmt.Sprintf("%dpx", size)
		}
		return settingsText("defaultFontSize")
	}
	commit := func() {
		confirmed := ui.Untrack(current)
		if size := int(draft.Peek()); size != confirmed {
			change(size)
			draft.Set(float64(ui.Untrack(current)))
		}
	}
	ui.Row().Style(s.Width(settingsPickerWidth), s.Height(settingsControlHeight), s.NoShrink(true), s.Gap(uiInsetPanel), s.Align(s.Center)).Children(func() {
		slider := ui.SliderBase(draft, 12, 24, ui.SliderOptions{Step: 1}).Style(s.Grow(1), s.MinWidth(0), s.Height(24), s.Padding(0, settingsControlInset)).
			Label(settingsText("fontSize")).Value(label)
		slider.OnPress(func(pressed bool) {
			dragging = pressed
			if !pressed {
				commit()
			}
		}).OnChange(func() {
			if !dragging {
				commit()
			}
		})
		settingsSliderSurface(slider, draft)
		ui.Text(label).Style(s.MinWidth(74), s.NoShrink(true), s.FontSize(settingsTextSize(12)), s.SingleLine(true), s.TextAlign(s.End), s.TextColor(settingsInk(settingsInkTextSecondary)))
	})
}

func (settings *nativeSettings) appearanceView() {
	appearance := settings.app.settingsSnapshot.Field(func(state *settingsSnapshot) *daemonprotocol.AppearanceSettings { return &state.Settings.Appearance }).Get
	ui.Column().Style(s.Width(s.Fill), s.Gap(uiInsetPage)).Children(func() {
		settingsPreviewRow("themeMode", "themeModeDescription", []settingsPreview{
			{"system", "system", 0}, {"light", "light", 0}, {"dark", "dark", 0},
		}, func() string { return appearance().ThemeMode }, func(v string) { settings.patch("appearance", "themeMode", v) })
		settingsPreviewRow("layoutDensity", "layoutDensityDescription", []settingsPreview{
			{"comfortable", "layoutComfortable", uiGapComfortable / 4}, {"standard", "layoutStandard", uiGapStandard / 4}, {"compact", "layoutCompact", uiGapCompact / 4},
		}, func() string { return appearance().LayoutDensity }, func(v string) { settings.patch("appearance", "layoutDensity", v) })
	})
	settingsHeading("typography")
	settingsGroup(func() {
		settingsRow("font", "", func() {
			system := settingsText("systemFont")
			settingsFontPicker(func() string {
				if font := appearance().FontFamily; font != "" {
					return font
				}
				return system
			}, func() []string { return append([]string{system}, settings.fonts.Get()...) }, func(font string) {
				if font == system {
					font = ""
				}
				settings.patch("appearance", "fontFamily", font)
			})
		})
		size := func() int { return appearance().FontSize }
		draft := ui.NewSignal(float64(ui.Untrack(size)))
		settingsRow("fontSize", "", func() {
			settingsFontSizeSlider(draft, size, func(size int) { settings.patch("appearance", "fontSize", size) })
		})
		ui.Column().Style(s.Width(s.Fill), s.Padding(0, uiInsetPanel, uiInsetPanel)).Children(func() {
			ui.Column().Style(s.Width(s.Fill), s.Padding(settingsRowInset), s.Gap(uiSpacing), s.Radius(settingsFieldRadius), s.Background(settingsInk(settingsInkControl))).Children(func() {
				ui.Text(settingsText("fontSampleTitle")).Style(s.Width(s.Fill), s.FontSize(func() float32 { return float32(draft.Get()) }), s.FontWeight(500), s.TextColor(settingsInk(settingsInkTextPrimary)))
				ui.Text(settingsText("fontSampleBody")).Style(s.Width(s.Fill), s.FontSize(func() float32 { return float32(draft.Get()) * .875 }), s.TextColor(settingsInk(settingsInkTextSecondary)))
			})
		})
	})
	settingsHeading("appIcon")
	settingsGroup(func() {
		ui.Column().Style(s.Width(s.Fill), s.Padding(settingsRowInset), s.Gap(settingsRowInset)).Role(ui.RoleRadioGroup).Label(settingsText("appIcon")).Children(func() {
			for row := range slices.Chunk(appIcons, 6) {
				ui.Row().Style(s.Width(s.Fill), s.Justify(s.SpaceAround)).Children(func() {
					for _, icon := range row {
						selected := func() bool { return appearance().AppIconColor == icon.ID }
						button := settingsChoiceButton(settingsText(icon.ID), selected, func() {
							settings.patch("appearance", "appIconColor", icon.ID)
						}).Style(s.Width(40), s.Height(40), s.Padding(uiInsetPopup), s.Radius(uiRadiusPopup), settingsHoverFill())
						button.Draw(func(p *ui.Painter, r ui.Rect) {
							if ui.Untrack(selected) {
								settingsChoiceFrame(p, r, uiRadiusPopup)
							}
						}).Children(func() { ui.Image(settingsIconBitmaps[icon.ID]).Style(s.Width(32), s.Height(32)) })
						ui.Effect(func() { selected(); button.Repaint() })
					}
				})
			}
		})
	})
	settingsHeading("liveCardIcons")
	settingsGroup(func() {
		source := func() string { return settings.app.settingsSnapshot.Get().Settings.General.FeedIcon.Source }
		settingsRow("iconFeed", "", func() {
			settingsPicker("iconFeed", source, func() []settingsChoice {
				return []settingsChoice{{"faviconIm", "Favicon.im", false}, {"google", "Google", false}, {"vemetric", "Vemetric", false}, {"duckDuckGo", "DuckDuckGo", false}, {"custom", settingsText("custom"), false}}
			}, func(v string) {
				patch := settingsObject{"source": v}
				if template, ok := settingsIconTemplates[v]; ok {
					patch["template"] = template
				}
				settings.patch("general", "feedIcon", patch)
			})
		})
		ui.Show(func() bool { return source() == "custom" }, func() {
			ui.Column().Style(s.Width(s.Fill), s.Gap(uiInsetPanel), s.Padding(0, settingsRowInset, settingsRowInset)).Children(func() {
				settingsLabelWithHelp("urlTemplate", func() string {
					return locales.NativeIconTemplateHint("{hostname}", "{origin}", "{url}")
				})
				changed := func() bool {
					return settings.template.Get() != settings.app.settingsSnapshot.Get().Settings.General.FeedIcon.Template
				}
				save := func() {
					if ui.Untrack(changed) {
						settings.patch("general", "feedIcon", settingsObject{"template": strings.TrimSpace(settings.template.Peek())})
					}
				}
				ui.Row().Style(s.Width(s.Fill), s.Gap(uiInsetPanel)).Children(func() {
					settingsField("urlTemplate", settings.template).OnSubmit(save).Style(s.Grow(1), s.MinWidth(0))
					settingsAction(settingsText("apply")).Disabled(func() bool { return !changed() }).OnClick(save)
				})
			})
		})
	})
}

var settingsIconTemplates = map[string]string{
	"faviconIm":  "https://favicon.im/{hostname}?larger=true",
	"google":     "https://t3.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url={origin}&size=128",
	"duckDuckGo": "https://icons.duckduckgo.com/ip3/{hostname}.ico",
	"vemetric":   "https://favicon.vemetric.com/{hostname}?size=128&format=webp",
}
