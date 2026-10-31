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
		a.settings = mygo.NewWindow(mygo.WindowOptions{Title: locales.SettingsTitle(), Width: 520, Height: 520, MinWidth: 480, MinHeight: 420, StateKey: "settings", Content: ui.View(a.settingsView)})
		a.settings.OnClosed(func() {
			a.settings = nil
			if a.window == nil {
				mygo.App.Dock.Hide()
			}
		})
	}
	if a.settings.IsMinimized() {
		a.settings.Restore()
	}
	a.settings.Show()
	a.settings.Focus()
}

func (a *desktopApp) settingsView(c *ui.Context) {
	ui.Scroll(c).Fill().Children(func() {
		ui.Column(c).FillWidth().Padding(24).Gap(16).Children(func() {
			ui.Text(c, locales.Desktop()).FontSize(24).Bold()
			ui.Column(c).Gap(6).Children(func() {
				ui.Text(c, locales.WindowZoom()).Bold()
				ui.Row(c).Gap(12).Children(func() {
					if ui.Button(c, "−").Label(locales.ZoomOut()).Clicked() {
						a.setZoom(a.zoom - .1)
					}
					ui.Text(c, fmt.Sprintf("%.0f%%", a.zoom*100))
					if ui.Button(c, "+").Label(locales.ZoomIn()).Clicked() {
						a.setZoom(a.zoom + .1)
					}
					if ui.Button(c, locales.Reset()).Clicked() {
						a.setZoom(1)
					}
				})
			})
			ui.Column(c).Gap(6).Children(func() {
				ui.Text(c, locales.CommandLineTool()).Bold()
				ui.Text(c, locales.CommandLineHelp()).FontSize(13)
				if ui.Button(c, locales.InstallCLI()).Clicked() {
					a.installCLI()
				}
			})
			ui.Row(c).Gap(12).Children(func() {
				if ui.Button(c, locales.ConfigurationFolder()).Clicked() {
					go mygo.Shell.OpenPath(a.connection.Root)
				}
				if ui.Button(c, locales.Logs()).Clicked() {
					go func() {
						if path, err := mygo.App.Path(mygo.PathLogs); err == nil {
							_ = mygo.Shell.OpenPath(path)
						}
					}()
				}
			})
			ui.Text(c, locales.BackgroundHelp()).FontSize(13).MaxWidth(460)
			if a.settingsMessage != "" {
				ui.Text(c, a.settingsMessage).FontSize(13).MaxWidth(460)
			}
		})
	})
}

func (a *desktopApp) installCLI() {
	a.settingsMessage = locales.Installing()
	go func() {
		path, err := installCommandLineTool(a.resources, "")
		mygo.RunOnMain(func() {
			if err != nil {
				a.settingsMessage = err.Error()
			} else {
				a.settingsMessage = locales.Installed(path)
			}
			if a.settings != nil {
				a.settings.Invalidate()
			}
		})
	}()
}
