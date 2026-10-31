package main

import (
	"embed"
	"encoding/json"
	"errors"
	"runtime"

	"github.com/egoist/mygo"
)

// Generated from the canonical brand SVG and the shared Web theme palette.
//
//go:embed assets/icons/*.png assets/icons/colors.json
var appIconAssets embed.FS

type appIconVariant struct {
	ID  string `json:"id"`
	Hex string `json:"hex"`
	PNG []byte `json:"-"`
}

var appIcons = loadAppIcons()

func loadAppIcons() []appIconVariant {
	data, err := appIconAssets.ReadFile("assets/icons/colors.json")
	if err != nil {
		panic(err)
	}
	var icons []appIconVariant
	if err := json.Unmarshal(data, &icons); err != nil {
		panic(err)
	}
	for i := range icons {
		icons[i].PNG, err = appIconAssets.ReadFile("assets/icons/" + icons[i].ID + ".png")
		if err != nil {
			panic(err)
		}
	}
	return icons
}

func appIcon(color string) *appIconVariant {
	for i := range appIcons {
		if appIcons[i].ID == color {
			return &appIcons[i]
		}
	}
	return nil
}

func (a *desktopApp) selectedIconColor() string {
	if appIcon(a.iconColor) != nil {
		return a.iconColor
	}
	return "red"
}

var applyAppIcon = func(a *desktopApp, png []byte) error {
	if err := mygo.App.Dock.SetIcon(png); err != nil {
		return err
	}
	if a.window != nil {
		if err := a.window.SetIcon(png); err != nil {
			return err
		}
	}
	if a.tray != nil && runtime.GOOS != "darwin" {
		if err := a.tray.SetIcon(png, false); err != nil {
			return err
		}
	}
	if a.appIconMenuItem != nil {
		icon, err := mygo.NewMenuIcon(png, false)
		if err != nil {
			return err
		}
		a.appIconMenuItem.SetIcon(icon)
	}
	return nil
}

func (a *desktopApp) setIconColor(color string) error {
	icon := appIcon(color)
	if icon == nil || a.quitting {
		return errors.New("invalid app icon color")
	}
	previous := a.selectedIconColor()
	err := applyAppIcon(a, icon.PNG)
	if err == nil {
		a.iconColor = color
		err = a.savePreferences()
	}
	if err != nil {
		a.iconColor = previous
		err = errors.Join(err, applyAppIcon(a, appIcon(previous).PNG))
	}
	a.publishDesktopSettings()
	return err
}
