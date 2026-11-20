package app

import (
	"context"
	"embed"
	"errors"
	"runtime"

	"github.com/MoeForge/moego/json"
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

// SetIconColor mirrors confirmed shared settings on native surfaces.
func (d *Desktop) SetIconColor(ctx context.Context, color string, revision uint64) error {
	var err error
	appMain(func() {
		if ctx.Err() != nil || d.app.quitting || !d.app.isApplicationPage(mygo.CallerPage(ctx)) {
			err = errors.New("app icon requires the application page")
			return
		}
		err = d.app.syncIconColor(color, revision)
	})
	return err
}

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
	if a.iconColor != "" {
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

func (a *desktopApp) syncIconColor(color string, revision uint64) error {
	icon := appIcon(color)
	if icon == nil || a.quitting {
		return errors.New("invalid app icon color")
	}
	if revision < a.iconRevision {
		return nil
	}
	a.iconRevision = revision
	if a.iconColor == color {
		return nil
	}
	previous := a.selectedIconColor()
	err := applyAppIcon(a, icon.PNG)
	if err == nil {
		a.iconColor = color
	} else {
		a.iconColor = previous
		restoreErr := applyAppIcon(a, appIcon(previous).PNG)
		if restoreErr != nil {
			a.iconColor = ""
		}
		err = errors.Join(err, restoreErr)
	}
	a.invalidateSettings()
	return err
}
