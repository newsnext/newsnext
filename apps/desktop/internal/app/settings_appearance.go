package app

import (
	"fmt"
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
	settingsGroup(func() {
		settingsPreviewRow("themeMode", "themeModeDescription", []settingsPreview{
			{"system", "system", 0}, {"dark", "dark", 0}, {"light", "light", 0},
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
		ui.Column().Style(s.Width(s.Fill), s.Padding(0, settingsRowInset, settingsRowInset)).Children(func() {
			ui.Column().Style(s.Width(s.Fill), s.Padding(settingsRowInset), s.Gap(uiSpacing), s.Radius(max(0, settingsGroupRadius-settingsRowInset)), s.Background(s.Palette.Background)).Children(func() {
				ui.Text(settingsText("fontSampleTitle")).Style(s.Width(s.Fill), s.FontSize(func() float32 { return float32(draft.Get()) }), s.FontWeight(500), s.TextColor(settingsInk(settingsInkTextPrimary)))
				ui.Text(settingsText("fontSampleBody")).Style(s.Width(s.Fill), s.FontSize(func() float32 { return float32(draft.Get()) * .875 }), s.TextColor(settingsInk(settingsInkTextSecondary)))
			})
		})
	})
	settingsHeading("appIcon")
	settingsGroup(func() {
		ui.Column().Style(s.Width(s.Fill), s.Padding(settingsRowInset), s.Gap(settingsRowInset)).Role(ui.RoleRadioGroup).Label(settingsText("appIcon")).Children(func() {
			for row := 0; row < 2; row++ {
				ui.Row().Style(s.Width(s.Fill)).Children(func() {
					for _, icon := range appIcons[row*6 : row*6+6] {
						selected := func() bool { return appearance().AppIconColor == icon.ID }
						ui.Column().Style(s.Grow(1), s.Align(s.Center), s.Justify(s.Center), s.Gap(uiSpacing)).Children(func() {
							ui.ButtonBase().Style(s.Width(40), s.Height(40), s.Padding(uiSpacing), s.Radius(uiRadiusPopup), s.Background(s.Transparent),
								settingsHoverFill()).
								Role(ui.RoleRadio).Checked(selected).Label(settingsText(icon.ID)).
								OnClick(func() { settings.patch("appearance", "appIconColor", icon.ID) }).
								Children(func() { ui.Image(settingsIconBitmaps[icon.ID]).Style(s.Width(32), s.Height(32)) })
							ui.Box().Style(s.Width(3), s.Height(3), s.Radius(2), s.Background(func() s.Color {
								if selected() {
									return s.Hex(icon.Hex)
								}
								return s.Transparent
							}))
						})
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
				ui.Text(settingsText("urlTemplate")).Style(s.FontSize(settingsTextSize(13)))
				ui.Text(locales.NativeIconTemplateHint("{hostname}", "{origin}", "{url}")).Style(s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextFaint)), s.Width(s.Fill))
				changed := func() bool {
					return settings.template.Get() != settings.app.settingsSnapshot.Get().Settings.General.FeedIcon.Template
				}
				save := func() {
					if ui.Untrack(changed) {
						settings.patch("general", "feedIcon", settingsObject{"template": strings.TrimSpace(settings.template.Peek())})
					}
				}
				field := settingsField("urlTemplate", settings.template)
				field.Style(s.Width(s.Fill))
				field.OnSubmit(save)
				settingsAction(settingsText("apply")).Disabled(func() bool { return !changed() }).OnClick(save)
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
