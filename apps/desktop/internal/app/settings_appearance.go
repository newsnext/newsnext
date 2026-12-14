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
	ui.Row().Style(s.Width(180), s.Height(26), s.NoShrink(true), s.Gap(10), s.Align(s.Center)).Children(func() {
		slider := ui.SliderBase(draft, 12, 24, ui.SliderOptions{Step: 1}).Style(s.Grow(1), s.MinWidth(0), s.Height(24), s.Padding(0, 8)).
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
			{"comfortable", "layoutComfortable", 14}, {"standard", "layoutStandard", 10}, {"compact", "layoutCompact", 6},
		}, func() string { return appearance().LayoutDensity }, func(v string) { settings.patch("appearance", "layoutDensity", v) })
		settingsToggle("rememberBoardScrollPosition", "rememberBoardScrollPositionDescription", func() bool { return appearance().RememberBoardScrollPosition }, nil, func(enabled bool) {
			settings.patch("appearance", "rememberBoardScrollPosition", enabled)
		})
		settingsToggle("timelineScrollAnchoring", "timelineScrollAnchoringDescription", func() bool { return appearance().TimelineScrollAnchoring }, nil, func(enabled bool) {
			settings.patch("appearance", "timelineScrollAnchoring", enabled)
		})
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
		ui.Column().Style(s.Width(s.Fill), s.Padding(0, 12, 12)).Children(func() {
			ui.Column().Style(s.Width(s.Fill), s.Padding(12), s.Gap(5), s.Radius(9), s.Background(s.Palette.Background)).Children(func() {
				ui.Text(settingsText("fontSampleTitle")).Style(s.Width(s.Fill), s.FontSize(func() float32 { return float32(draft.Get()) }), s.FontWeight(500), s.TextColor(settingsInk(settingsInkTextPrimary)))
				ui.Text(settingsText("fontSampleBody")).Style(s.Width(s.Fill), s.FontSize(func() float32 { return float32(draft.Get()) * .875 }), s.TextColor(settingsInk(settingsInkTextSecondary)))
			})
		})
	})
	settingsHeading("appIcon")
	settingsGroup(func() {
		ui.Column().Style(s.Width(s.Fill), s.Padding(12), s.Gap(12)).Role(ui.RoleRadioGroup).Label(settingsText("appIcon")).Children(func() {
			for row := 0; row < 2; row++ {
				ui.Row().Style(s.Width(s.Fill)).Children(func() {
					for _, icon := range appIcons[row*6 : row*6+6] {
						selected := func() bool { return appearance().AppIconColor == icon.ID }
						ui.Column().Style(s.Grow(1), s.Align(s.Center), s.Justify(s.Center), s.Gap(4)).Children(func() {
							ui.ButtonBase().Style(s.Width(38), s.Height(38), s.Padding(2), s.Radius(10), s.Background(s.Transparent),
								settingsHoverFill()).
								Role(ui.RoleRadio).Checked(selected).Label(settingsText(icon.ID)).
								OnClick(func() { settings.patch("appearance", "appIconColor", icon.ID) }).
								Children(func() { ui.Image(settingsIconBitmaps[icon.ID]).Style(s.Width(34), s.Height(34)) })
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
			ui.Column().Style(s.Width(s.Fill), s.Gap(6), s.Padding(0, 12, 12)).Children(func() {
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

func (settings *nativeSettings) sourcesView() {
	field := settingsField("searchFeeds", settings.search).Placeholder(settingsText("searchFeeds"))
	field.Style(s.Width(s.Fill))
	ui.Show(settings.feedsLoading, func() {
		ui.Text(settingsText("loadingFeeds")).Style(s.FontSize(settingsTextSize(13)), s.Padding(12))
	})
	ui.Show(func() bool { return settings.feedsError.Get() != "" }, func() {
		settingsStatus(settings.feedsError.Get, true)
		settingsAction(settingsText("retry")).OnClick(func() { settings.feedsError.Set(""); settings.loadFeeds() })
	})
	matches := ui.NewMemoFunc(func() []settingsFeed {
		query := strings.ToLower(strings.TrimSpace(settings.search.Get()))
		result := []settingsFeed{}
		for _, feed := range settings.feeds.Get() {
			if query == "" || strings.Contains(strings.ToLower(feed.ID+" "+feed.Source.Title+" "+settingsFeedTitle(feed)+" "+feed.Metadata.Description), query) {
				result = append(result, feed)
			}
		}
		return result
	}, nil)
	ui.Text(func() string { return fmt.Sprintf("%d / %d", len(matches.Get()), len(settings.feeds.Get())) }).
		Style(s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextFaint)), s.Padding(10, 12, 6))
	ui.Show(func() bool { return len(matches.Get()) == 0 && settings.feedsLoaded.Get() }, func() {
		ui.Text(settingsText("noFeedsFound")).Style(s.FontSize(settingsTextSize(13)), s.Padding(12))
	})
	settingsGroup(func() {
		ui.For(matches, func(feed settingsFeed) string { return feed.ID }, func(feed settingsFeed) {
			ui.Column().Style(s.Width(s.Fill), s.Padding(10, 12), s.Gap(3)).Children(func() {
				title := settingsFeedTitle(feed)
				if title == "" {
					title = feed.Source.Title
				}
				ui.Text(title).Style(s.FontSize(settingsTextSize(14)), s.FontWeight(500), s.TextColor(settingsInk(settingsInkTextPrimary)), s.Width(s.Fill))
				if title != feed.Source.Title {
					ui.Text(feed.Source.Title).Style(s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextFaint)))
				}
				if feed.Metadata.Description != "" {
					ui.Text(feed.Metadata.Description).Style(s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextFaint)), s.Width(s.Fill))
				}
				ui.Text(feed.ID).Style(s.Font("monospace"), s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextFaint)), s.Width(s.Fill))
			})
		})
	})
}
func settingsFeedTitle(feed settingsFeed) string {
	parts := []string{}
	for _, part := range feed.Metadata.Title {
		value, _ := part.(string)
		if entity, ok := part.(map[string]any); ok {
			value, _ = entity["name"].(string)
		}
		if value = strings.TrimSpace(value); value != "" {
			parts = append(parts, value)
		}
	}
	return strings.Join(parts, " · ")
}

var settingsIconTemplates = map[string]string{
	"faviconIm":  "https://favicon.im/{hostname}?larger=true",
	"google":     "https://t3.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url={origin}&size=128",
	"duckDuckGo": "https://icons.duckduckgo.com/ip3/{hostname}.ico",
	"vemetric":   "https://favicon.vemetric.com/{hostname}?size=128&format=webp",
}
