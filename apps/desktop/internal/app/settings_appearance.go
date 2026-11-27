package app

import (
	"fmt"
	"strings"

	"github.com/egoist/mygo/ui"
	"newsnext/desktop/internal/app/locales"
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

type settingsFontSizeDraft struct {
	value   float64
	pressed bool
}

func settingsFontSizeSlider(c *ui.Context, current int, change func(int)) {
	row := ui.Row(c.Key("font-size-slider")).Width(180).Height(26).Shrink(0).Gap(10).AlignItems(ui.Center)
	draft := ui.Local(row, "draft", func() settingsFontSizeDraft { return settingsFontSizeDraft{} })
	if !draft.pressed {
		draft.value = float64(current)
	}
	row.Children(func() {
		slider := ui.SliderBase(c, &draft.value, 12, 24).Step(1).Grow(1).MinWidth(0).Height(24).Padding(0, 8).Label(settingsText("fontSize"))
		changed := slider.Changed()
		pressed := slider.Pressed()
		if (changed || draft.pressed) && !pressed && int(draft.value) != current {
			change(int(draft.value))
		}
		draft.pressed = pressed
		settingsSliderSurface(slider, float32((draft.value-12)/12))
		label := fmt.Sprintf("%dpx", int(draft.value))
		if draft.value == 16 {
			label = settingsText("defaultFontSize")
		}
		slider.Value(label)
		ui.Text(c, label).MinWidth(74).Shrink(0).FontSize(settingsTextSize(c, 12)).SingleLine().TextAlign(ui.End).TextColor(settingsInk(c, settingsInkTextSecondary))
	})
}

func (s *nativeSettings) appearanceView(c *ui.Context) {
	appearance := s.snapshot.Settings.Appearance
	iconColor := appearance.AppIconColor
	settingsGroup(c, func() {
		settingsRow(c, "themeMode", "themeModeDescription", func() {
			settingsSegments(c, "theme", []string{"system", "dark", "light"}, []string{settingsText("system"), settingsText("dark"), settingsText("light")}, appearance.ThemeMode, func(v string) { s.patch("appearance", "themeMode", v) })
		})
		settingsRow(c, "layoutDensity", "layoutDensityDescription", func() {
			settingsSegments(c, "layout-density", []string{"comfortable", "standard", "compact"}, []string{settingsText("layoutComfortable"), settingsText("layoutStandard"), settingsText("layoutCompact")}, appearance.LayoutDensity, func(v string) { s.patch("appearance", "layoutDensity", v) })
		})
		settingsToggle(c, "timelineScrollAnchoring", "timelineScrollAnchoringDescription", appearance.TimelineScrollAnchoring, false, func(enabled bool) {
			s.patch("appearance", "timelineScrollAnchoring", enabled)
		})
	})
	settingsHeading(c, "typography")
	settingsGroup(c, func() {
		settingsRow(c, "font", "", func() {
			current := appearance.FontFamily
			if current == "" {
				current = settingsText("systemFont")
			}
			fonts := append([]string{settingsText("systemFont")}, s.fonts...)
			settingsFontPicker(c, current, fonts, func(font string) {
				if font == settingsText("systemFont") {
					font = ""
				}
				s.patch("appearance", "fontFamily", font)
			})
		})
		settingsRow(c, "fontSize", "", func() {
			settingsFontSizeSlider(c, appearance.FontSize, func(size int) { s.patch("appearance", "fontSize", size) })
		})
	})
	settingsHeading(c, "appIcon")
	settingsGroup(c, func() {
		ui.Column(c).FillWidth().Padding(12).Gap(12).Role(ui.RoleRadioGroup).Label(settingsText("appIcon")).Children(func() {
			for row := 0; row < 2; row++ {
				ui.Row(c).FillWidth().Children(func() {
					for _, icon := range appIcons[row*6 : row*6+6] {
						ui.Column(c.Key(icon.ID)).Grow(1).Center().Gap(4).Children(func() {
							b := ui.ButtonBase(c).Size(38, 38).Padding(2).Radius(10).Background(ui.Transparent).Role(ui.RoleRadio).Checked(iconColor == icon.ID).Label(settingsText(icon.ID))
							if b.Hovered() {
								b.Background(settingsInk(c, settingsInkHover))
							}
							if b.FocusVisible() {
								b.Border(1, c.Theme().Accent.Alpha(.6))
							}
							b.Children(func() { ui.Image(c, settingsIconBitmaps[icon.ID]).Size(34, 34) })
							dot := ui.Transparent
							if iconColor == icon.ID {
								dot = ui.Hex(icon.Hex)
							}
							ui.Box(c).Size(3, 3).Radius(2).Background(dot)
							if b.Clicked() {
								s.patch("appearance", "appIconColor", icon.ID)
							}
						})
					}
				})
			}
		})
	})
	settingsHeading(c, "liveCardIcons")
	settingsGroup(c, func() {
		settingsRow(c, "iconFeed", "", func() {
			options := []settingsChoice{{"faviconIm", "Favicon.im", false}, {"google", "Google", false}, {"vemetric", "Vemetric", false}, {"duckDuckGo", "DuckDuckGo", false}, {"custom", settingsText("custom"), false}}
			settingsPicker(c, "iconFeed", s.snapshot.Settings.General.FeedIcon.Source, options, func(v string) {
				icon := settingsObject{"source": v}
				if template, ok := settingsIconTemplates[v]; ok {
					icon["template"] = template
				}
				s.patch("general", "feedIcon", icon)
			})
		})
		if s.snapshot.Settings.General.FeedIcon.Source == "custom" {
			ui.Column(c).FillWidth().Padding(0, 12, 12).Gap(6).Children(func() {
				ui.Text(c, settingsText("urlTemplate")).FontSize(settingsTextSize(c, 13))
				ui.Text(c, locales.NativeIconTemplateHint("{hostname}", "{origin}", "{url}")).FontSize(settingsTextSize(c, 12)).TextColor(settingsInk(c, settingsInkTextFaint)).Wrap().FillWidth()
				field := settingsField(c, "urlTemplate", &s.template).FillWidth()
				if field.Submitted() {
					s.patch("general", "feedIcon", settingsObject{"template": strings.TrimSpace(s.template)})
				}
				if settingsAction(c, settingsText("apply")).Disabled(s.template == s.snapshot.Settings.General.FeedIcon.Template).Clicked() {
					s.patch("general", "feedIcon", settingsObject{"template": strings.TrimSpace(s.template)})
				}
			})
		}
	})
}

func (s *nativeSettings) sourcesView(c *ui.Context) {
	s.loadFeeds()
	settingsField(c, "searchFeeds", &s.search).FillWidth().Placeholder(settingsText("searchFeeds"))
	if s.feedsLoading {
		ui.Text(c, settingsText("loadingFeeds")).FontSize(settingsTextSize(c, 13)).Padding(12)
	}
	if s.feedsError != "" {
		ui.Text(c, s.feedsError).FontSize(settingsTextSize(c, 13)).TextColor(c.Theme().Danger).Wrap().FillWidth()
		if settingsAction(c, settingsText("retry")).Clicked() {
			s.feedsError = ""
			s.loadFeeds()
		}
	}
	query := strings.ToLower(strings.TrimSpace(s.search))
	matches := []settingsFeed{}
	for _, feed := range s.feeds {
		if query == "" || strings.Contains(strings.ToLower(feed.ID+" "+feed.Source.Title+" "+settingsFeedTitle(feed)+" "+feed.Metadata.Description), query) {
			matches = append(matches, feed)
		}
	}
	ui.Text(c, fmt.Sprintf("%d / %d", len(matches), len(s.feeds))).FontSize(settingsTextSize(c, 12)).TextColor(settingsInk(c, settingsInkTextFaint)).Padding(10, 12, 6)
	if len(matches) == 0 && s.feedsLoaded {
		ui.Text(c, settingsText("noFeedsFound")).FontSize(settingsTextSize(c, 13)).Padding(12)
	}
	settingsGroup(c, func() {
		for _, feed := range matches {
			ui.Column(c.Key(feed.ID)).FillWidth().Padding(10, 12).Gap(3).Children(func() {
				title := settingsFeedTitle(feed)
				if title == "" {
					title = feed.Source.Title
				}
				ui.Text(c, title).FontSize(settingsTextSize(c, 14)).FontWeight(500).TextColor(settingsInk(c, settingsInkTextPrimary)).FillWidth().Wrap()
				if title != feed.Source.Title {
					ui.Text(c, feed.Source.Title).FontSize(settingsTextSize(c, 12)).TextColor(settingsInk(c, settingsInkTextFaint))
				}
				if feed.Metadata.Description != "" {
					ui.Text(c, feed.Metadata.Description).FontSize(settingsTextSize(c, 12)).TextColor(settingsInk(c, settingsInkTextFaint)).FillWidth().Wrap()
				}
				ui.Text(c, feed.ID).Font("monospace").FontSize(settingsTextSize(c, 12)).TextColor(settingsInk(c, settingsInkTextFaint)).FillWidth().Wrap()
			})
		}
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
