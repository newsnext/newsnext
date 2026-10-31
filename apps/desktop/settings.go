package main

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
	"newsnext/desktop/locales"
)

type preferences struct {
	Zoom float64 `json:"zoom"`
}

func (a *desktopApp) loadPreferences() {
	data, err := os.ReadFile(filepath.Join(a.connection.Root, "runtime", "desktop", "window.json"))
	var p preferences
	if err == nil && json.Unmarshal(data, &p) == nil && p.Zoom >= .5 && p.Zoom <= 2 {
		a.zoom = p.Zoom
	}
}

func (a *desktopApp) setZoom(value float64) {
	a.zoom = math.Max(.5, math.Min(2, math.Round(value*10)/10))
	if a.window != nil {
		a.window.Page().SetZoomFactor(a.zoom)
	}
	p := preferences{Zoom: a.zoom}
	path := filepath.Join(a.connection.Root, "runtime", "desktop", "window.json")
	// Preference writes are serialized on the native event thread.
	data, err := json.Marshal(p)
	if err == nil {
		err = os.MkdirAll(filepath.Dir(path), 0o700)
	}
	if err == nil {
		err = os.WriteFile(path+".tmp", data, 0o600)
	}
	if err == nil {
		err = os.Rename(path+".tmp", path)
	}
	if err != nil {
		a.report(err)
	}
	if a.settings != nil {
		a.settings.Invalidate()
	}
}

func (a *desktopApp) showSettings() {
	if a.quitting || a.connection.Backend == "" {
		return
	}
	mygo.App.Dock.Show()
	if a.settings == nil {
		a.settings = mygo.NewWindow(mygo.WindowOptions{Title: locales.SettingsTitle(), Width: 520, Height: 560, MinWidth: 480, MinHeight: 420, DisableMaximize: true, DisableMinimize: true, AutoHideMenuBar: true, StateKey: "settings", Content: ui.View(a.settingsView)})
		a.settings.OnClosed(func() {
			a.settings = nil
			a.syncDock()
		})
	}
	if a.settings.IsMinimized() {
		a.settings.Restore()
	}
	a.settings.Show()
	a.settings.Focus()
	mygo.App.Focus()
}

// Native operations are replaceable in UI tests; their implementations stay
// outside the view so tests exercise clicks and keys without opening windows.
var installCLICommand = installCommandLineTool
var settingsMain = mygo.RunOnMain
var closeSettingsWindow = func(window *mygo.Window) {
	if window != nil {
		window.Close()
	}
}

func (a *desktopApp) settingsView(c *ui.Context) {
	tx := locales.In(c.Locale())
	theme := c.Theme()
	c.Root().Background(theme.Background)
	close := func() { closeSettingsWindow(a.settings) }
	c.OnShortcut(ui.Cmd, ui.KeyW, close)
	c.OnShortcut(0, ui.KeyEscape, close)
	ui.Scroll(c).Fill().Padding(24).Gap(16).Children(func() {
		group := func(title string, content func()) {
			ui.Column(c).FillWidth().Gap(6).Children(func() {
				ui.Text(c, title).FontSize(12).Bold().TextColor(theme.TextMuted)
				ui.Column(c).FillWidth().Radius(10).Background(theme.Surface).Border(1, theme.Border).Dividers(1, theme.Border).Children(content)
			})
		}
		row := func(label, description string, control func()) {
			ui.Row(c).FillWidth().Padding(12).Gap(12).AlignItems(ui.Center).Children(func() {
				ui.Column(c).Grow(1).Shrink(1).MinWidth(0).Gap(4).Children(func() {
					ui.Text(c, label).FontSize(13).Bold()
					if description != "" {
						ui.Text(c, description).FontSize(12).TextColor(theme.TextMuted).LineHeight(1.4)
					}
				})
				control()
			})
		}
		group(tx.General(), func() {
			row(tx.WindowZoom(), "", func() {
				ui.Row(c).Gap(8).AlignItems(ui.Center).Children(func() {
					if ui.Button(c, "−").Label(tx.ZoomOut()).Disabled(a.zoom <= .5).Clicked() {
						a.setZoom(a.zoom - .1)
					}
					ui.Text(c, fmt.Sprintf("%.0f%%", a.zoom*100)).Width(44).FontSize(13)
					if ui.Button(c, "+").Label(tx.ZoomIn()).Disabled(a.zoom >= 2).Clicked() {
						a.setZoom(a.zoom + .1)
					}
					if ui.Button(c, tx.Reset()).Disabled(a.zoom == 1).Clicked() {
						a.setZoom(1)
					}
				})
			})
		})
		group(tx.Integration(), func() {
			row(tx.CommandLineTool(), tx.CommandLineHelp(), func() {
				if ui.Button(c, tx.InstallCLI()).Disabled(a.settingsInstalling).Clicked() {
					a.installCLI()
				}
			})
			if a.settingsInstalling {
				ui.Text(c, tx.Installing()).FontSize(12).Padding(12)
			}
			if a.settingsInstallPath != "" {
				ui.Text(c, tx.Installed(a.settingsInstallPath)).FontSize(12).Padding(12)
			}
			if a.settingsMessage != "" {
				ui.Text(c, a.settingsMessage).FontSize(12).TextColor(theme.Danger).Padding(12)
			}
		})
		group(tx.Updates(), func() {
			help := tx.UpdateHelp()
			if !a.updatesAvailable {
				help = tx.UpdatesUnavailable()
			}
			row("NewsNext "+mygo.App.Version(), help, func() {
				if ui.Button(c, tx.CheckForUpdates()).Clicked() {
					a.checkUpdates()
				}
			})
			if a.updatesAvailable {
				row(tx.AutomaticChecks(), "", func() {
					automatic := a.updatesAutomatic
					if ui.Switch(c, &automatic).Label(tx.AutomaticChecks()).Changed() {
						a.setAutomaticUpdateChecks(automatic)
					}
				})
			}
		})
		group(tx.LocalFiles(), func() {
			row(tx.ConfigurationFolder(), "", func() {
				if ui.Button(c, tx.Open()).Label(tx.ConfigurationFolder()).Clicked() {
					go mygo.Shell.OpenPath(a.connection.Root)
				}
			})
			row(tx.Logs(), "", func() {
				if ui.Button(c, tx.Open()).Label(tx.Logs()).Clicked() {
					go func() {
						if path, err := mygo.App.Path(mygo.PathLogs); err == nil {
							_ = mygo.Shell.OpenPath(path)
						}
					}()
				}
			})
		})
		ui.Text(c, tx.BackgroundHelp()).FontSize(12).TextColor(theme.TextMuted).LineHeight(1.4)
	})
}

func (a *desktopApp) installCLI() bool {
	if a.settingsInstalling || a.quitting {
		return false
	}
	a.settingsInstalling = true
	a.settingsMessage, a.settingsInstallPath = "", ""
	if a.settings != nil {
		a.settings.Invalidate()
	}
	go func() {
		path, err := installCLICommand(a.resources, "")
		settingsMain(func() {
			if a.quitting {
				return
			}
			a.settingsInstalling = false
			if err != nil {
				a.settingsMessage = err.Error()
			} else {
				a.settingsInstallPath = path
			}
			if a.settings != nil {
				a.settings.Invalidate()
			}
		})
	}()
	return true
}
