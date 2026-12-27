package app

// Use the same insets for measured layout, selection painting and hit targets.
const (
	settingsPageInset         = 5 * uiSpacing
	settingsRowInset          = 3 * uiSpacing
	settingsRowHeight         = 52
	settingsGroupRadius       = uiRadiusShell - uiInsetShell
	settingsFieldRadius       = settingsGroupRadius - uiInsetPanel
	settingsControlHeight     = 26
	settingsControlRadius     = settingsControlHeight / 2
	settingsControlInset      = uiInsetPanel
	settingsPickerWidth       = 180
	settingsPickerPanelRadius = settingsControlRadius + uiInsetPopup
	settingsPickerPanelWidth  = settingsPickerWidth + 2*uiInsetPopup
	settingsSegmentHeight     = 6 * uiSpacing
	settingsSegmentRadius     = settingsSegmentHeight / 2
	settingsSegmentsRadius    = settingsSegmentRadius + uiInsetPopup
)
