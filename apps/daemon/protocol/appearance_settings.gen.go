// Code generated from appearanceSettingsSchema. DO NOT EDIT.
package protocol

type AppearanceSettings struct {
	LocalePreference            string `json:"localePreference"`
	ThemeMode                   string `json:"themeMode"`
	FontFamily                  string `json:"fontFamily"`
	FontSize                    int    `json:"fontSize"`
	LayoutDensity               string `json:"layoutDensity"`
	RememberBoardScrollPosition bool   `json:"rememberBoardScrollPosition"`
	TimelineScrollAnchoring     bool   `json:"timelineScrollAnchoring"`
	AppIconColor                string `json:"appIconColor"`
}
