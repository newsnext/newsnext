package app

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	"newsnext/server/runtime/browser"
)

type browserDialog func(mygo.OpenDialogOptions) ([]string, error)

func applicationName(app string) string {
	name := filepath.Base(app)
	if runtime.GOOS != "linux" {
		name = strings.TrimSuffix(name, filepath.Ext(name))
	}
	return name
}

func suggestedFamily(app string) string {
	name := applicationName(app)
	if known := browser.Identify(name); known.Family != "" {
		return known.Family
	}
	if strings.Contains(strings.ToLower(name), "firefox") {
		return browser.Firefox
	}
	// Firefox derivatives such as Zen ship Gecko resources even when their
	// application name has no reference to Firefox.
	resources := filepath.Dir(app)
	if runtime.GOOS == "darwin" {
		resources = filepath.Join(app, "Contents", "Resources")
	}
	if info, err := os.Stat(filepath.Join(resources, "omni.ja")); err == nil && !info.IsDir() {
		return browser.Firefox
	}
	return browser.Chromium
}

func suggestedLocation(app, family string) string {
	home, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	name := applicationName(app)
	id := browser.Identify(name).ID
	var mozilla string
	for _, b := range browser.Presets(runtime.GOOS, home) {
		if b.ID == id && b.Family == family {
			return b.Location
		}
		if b.ID == browser.Firefox {
			mozilla = b.Location
		}
	}
	if family == browser.Firefox {
		// Unknown Firefox forks often share Mozilla's host lookup.
		return mozilla
	}
	if runtime.GOOS == "windows" {
		return name
	}
	base := filepath.Join(home, "Library", "Application Support")
	if runtime.GOOS == "linux" {
		base = filepath.Join(home, ".config")
		name = strings.ToLower(strings.ReplaceAll(name, " ", "-"))
	}
	dir := filepath.Join(base, name)
	nested := filepath.Join(dir, "User Data")
	if info, err := os.Stat(nested); err == nil && info.IsDir() {
		return nested
	}
	return dir
}

func updateBrowsers(root string, original browser.Browser, next *browser.Browser) error {
	list, err := browser.Load(root)
	if err != nil {
		return err
	}
	if original.App == "" {
		if next == nil {
			return browser.ErrInvalid
		}
		list = append(list, *next)
	} else {
		i := slices.Index(list, original)
		if i < 0 {
			return browser.ErrInvalid
		}
		if next == nil {
			list = slices.Delete(list, i, i+1)
		} else {
			list[i] = *next
		}
	}
	return browser.Save(root, list)
}

func browserEditor(root string, original browser.Browser, open browserDialog, close func(), changed func(string)) {
	app := ui.NewSignal(original.App)
	name := ui.NewSignal(original.Name)
	family := ui.NewSignal(original.Family)
	home, _ := os.UserHomeDir()
	shortPath := func(path string) string {
		if runtime.GOOS != "windows" && home != "" && strings.HasPrefix(path, home+"/") {
			return "~" + strings.TrimPrefix(path, home)
		}
		return path
	}
	location := ui.NewSignal(shortPath(original.Location))
	fullPath := func() string {
		path := strings.TrimSpace(location.Peek())
		if runtime.GOOS != "windows" && home != "" && strings.HasPrefix(path, "~/") {
			return filepath.Join(home, path[2:])
		}
		return path
	}
	message := ui.NewSignal("")
	editing := original.App != ""
	choose := func(opts mygo.OpenDialogOptions) string {
		paths, err := open(opts)
		if err != nil {
			message.Set(err.Error())
		}
		if len(paths) == 0 {
			return ""
		}
		message.Set("")
		return paths[0]
	}
	pick := func() {
		opts := mygo.OpenDialogOptions{Title: settingsText("chooseBrowser")}
		switch runtime.GOOS {
		case "darwin":
			opts.DefaultPath = "/Applications"
			opts.Filters = []mygo.FileFilter{{Name: opts.Title, Extensions: []string{"app"}}}
		case "windows":
			opts.Filters = []mygo.FileFilter{{Name: opts.Title, Extensions: []string{"exe"}}}
		}
		path := choose(opts)
		if path == "" {
			return
		}
		app.Set(path)
		name.Set(applicationName(path))
		f := suggestedFamily(path)
		family.Set(f)
		location.Set(shortPath(suggestedLocation(path, f)))
	}
	ui.Row().Style(s.Width(s.Fill), s.Gap(uiInsetPanel)).Children(func() {
		settingsLabel(settingsText("browserApplication")).Style(s.Grow(1))
		ui.Show(func() bool { return app.Get() != "" }, func() {
			settingsLabel(func() string { return filepath.Base(app.Get()) }).Style(s.MinWidth(0), s.SingleLine(true))
		})
		settingsAction(settingsText("chooseBrowser")).OnClick(pick)
	})
	ui.Row().Style(s.Width(s.Fill), s.Gap(uiInsetPanel)).Children(func() {
		settingsLabel(settingsText("browserName")).Style(s.Grow(1))
		settingsField("browserName", name).Style(s.Width(settingsPickerWidth))
	})
	ui.Row().Style(s.Width(s.Fill), s.Gap(uiInsetPanel)).Children(func() {
		settingsLabel(settingsText("browserFamily")).Style(s.Grow(1))
		settingsSegments("browserFamily", []string{browser.Chromium, browser.Firefox}, []string{"Chromium", "Firefox"}, family.Get, func(f string) {
			if path := app.Peek(); path != "" && fullPath() == suggestedLocation(path, family.Peek()) {
				location.Set(shortPath(suggestedLocation(path, f)))
			}
			family.Set(f)
		})
	})
	label := "browserDirectory"
	if runtime.GOOS == "windows" {
		label = "browserRegistry"
	}
	ui.Row().Style(s.Width(s.Fill), s.Gap(uiInsetPanel)).Children(func() {
		settingsLabel(settingsText(label)).Style(s.NoShrink(true))
		settingsField(label, location).Style(s.Grow(1), s.MinWidth(0))
		if runtime.GOOS != "windows" {
			settingsAction(settingsText("chooseDirectory")).OnClick(func() {
				path := choose(mygo.OpenDialogOptions{Title: settingsText(label), DefaultPath: fullPath(), Directory: true, ShowHiddenFiles: true})
				if path != "" {
					location.Set(shortPath(path))
				}
			})
		}
	})
	armed := ui.NewSignal(false)
	ui.Show(func() bool { return message.Get() != "" }, func() {
		browserNote(message.Get).Role(ui.RoleStatus).Style(s.TextColor(s.Palette.Danger))
	}, func() {
		ui.Show(armed.Get, func() { browserNote(settingsText("removeBrowserHelp")) })
	})
	save := func(next *browser.Browser) {
		if err := updateBrowsers(root, original, next); err != nil {
			switch {
			case errors.Is(err, browser.ErrDuplicate):
				message.Set(settingsText("browserDuplicate"))
			case errors.Is(err, browser.ErrInvalid):
				message.Set(settingsText("browserInvalid"))
			default:
				message.Set(err.Error())
			}
			return
		}
		if next == nil {
			changed("")
		} else {
			changed(next.Name)
		}
	}
	ui.Row().Style(s.Width(s.Fill), s.Gap(uiInsetPanel)).Children(func() {
		if editing {
			settingsAction(func() string {
				if armed.Get() {
					return settingsText("confirmRemoveBrowser")
				}
				return settingsText("removeBrowser")
			}).OnClick(func() {
				if armed.Peek() {
					save(nil)
					return
				}
				message.Set("")
				armed.Set(true)
			})
		}
		ui.Box().Style(s.Grow(1))
		settingsSecondary("cancel").OnClick(close)
		settingsAction(settingsText("saveBrowser")).Disabled(func() bool {
			return app.Get() == "" || strings.TrimSpace(name.Get()) == "" || strings.TrimSpace(location.Get()) == ""
		}).OnClick(func() {
			save(&browser.Browser{App: app.Peek(), Name: strings.TrimSpace(name.Peek()), Family: family.Peek(), Location: fullPath()})
		})
	})
}
