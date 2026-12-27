package app

import (
	"runtime"
	"slices"
	"strings"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
	"newsnext/desktop/internal/app/locales"
)

type settingsTab struct {
	id         string
	icon       *ui.SVG
	groupStart bool
}

func settingsTabIndex(id string) int {
	return slices.IndexFunc(settingsTabs[:], func(tab settingsTab) bool { return tab.id == id })
}

func validSettingsTab(id string) bool { return settingsTabIndex(id) >= 0 }

func (a *desktopApp) selectSettingsTab(tab string) {
	a.settingsTab = tab
	if a.settings != nil {
		a.settings.tab.Set(settingsTabIndex(tab))
	}
}

func (a *desktopApp) showAbout() {
	a.selectSettingsTab("about")
	a.showSettings()
}

// A settings-only link opens the native window directly.
func settingsRoute(href string) (string, bool) {
	u, err := parseAppRoute(href)
	if err != nil || u.RawQuery != "" || u.Fragment != "" {
		return "", false
	}
	tab, ok := strings.CutPrefix(u.Path, "/settings/")
	return tab, ok && validSettingsTab(tab)
}

// Settings renders entirely in MyGo. It never creates a page or loads Web assets.
func (a *desktopApp) showSettings() {
	if a.quitting {
		return
	}
	if !validSettingsTab(a.settingsTab) {
		a.selectSettingsTab("general")
	}
	a.requested, a.pendingRoute = false, ""
	a.settingsRequested = true
	if a.connection.Backend == "" {
		if a.backendState == "failed" {
			a.startBackend()
		}
		return
	}
	mygo.App.Dock.Show()
	a.refreshCLIInstallation()
	if a.settingsWindow == nil {
		a.settings = newNativeSettings(a)
		win := mygo.NewWindow(mygo.WindowOptions{
			Title: locales.SettingsTitle(), Width: 760, Height: 560, UseContentSize: true,
			MinWidth: 720, MinHeight: 420, DisableMaximize: true, DisableFullScreen: true,
			TitleBarStyle: nativeTitleBar(), StateKey: "settings", Hidden: true,
			Vibrancy:        mygo.VibrancySidebar,
			BackgroundColor: "light-dark(" + settingsLightBackground + ", " + settingsDarkBackground + ")", Content: ui.View(a.settings.view),
		})
		a.settingsWindow = win
		win.OnReadyToShow(func() {
			if a.settingsWindow == win && !a.quitting {
				showNativeWindow(win)
				a.settingsRequested = false
			}
		})
		win.OnFocus(func() {
			a.refreshCLIInstallation()
			a.openAtLogin = getOpenAtLogin()
			a.settings.syncStartup()
		})
		win.OnBlur(func() {
			if a.settings != nil {
				a.settings.recording.Set("")
			}
		})
		win.OnClosed(func() {
			a.settings.stopNotificationTest()
			a.stopSettingsSession()
			a.settingsWindow, a.settings = nil, nil
			a.settingsRequested = false
			a.syncDock()
		})
		a.startSettingsSession()
		return
	}
	a.settingsRequested = false
	showNativeWindow(a.settingsWindow)
}

func nativeTitleBar() mygo.TitleBarStyle {
	if runtime.GOOS == "darwin" || runtime.GOOS == "windows" {
		return mygo.TitleBarHiddenInset
	}
	return mygo.TitleBarDefault
}

func showNativeWindow(w *mygo.Window) {
	if w.IsMinimized() {
		w.Restore()
	}
	w.Show()
	w.Focus()
	mygo.App.Focus()
}

func (a *desktopApp) stopSettingsSession() {
	if a.settings != nil && a.settings.cancel != nil {
		a.settings.cancel()
		if a.settings.portTimer != nil {
			a.settings.portTimer.Stop()
			a.settings.portTimer = nil
		}
		if a.settings.portCancel != nil {
			a.settings.portCancel()
			a.settings.portCancel = nil
		}
		a.settings.portResult.Set(settingsPortResult{})
		a.settings.recording.Set("")
		a.settings.rpc.Set(nativeRPC{})
		a.settings.cancel = nil
	}
}
