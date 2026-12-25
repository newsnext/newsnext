package app

import (
	"context"
	"embed"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	"newsnext/desktop/internal/app/locales"
	"newsnext/server/runtime/browser"
)

func (settings *nativeSettings) browserView() {
	browserIntegration(settings.app.root, settings.app.resources, mygo.Shell, mygo.Dialog.Open, settings.connections.Get, settings.app.changeBrowserConnection)
}

type browserSettingsView struct {
	root, resources string
	open            browserDialog
	local           *ui.Async[localBrowsers]
	state           func() settingsConnections
	rescan          func()
	change          func(string, settingsObject)
}

func browserIntegration(root, resources string, shell browserShell, open browserDialog, state func() settingsConnections, change func(string, settingsObject)) {
	revision := ui.NewSignal(0)
	rescan := func() { revision.Set(revision.Peek() + 1) }
	local := ui.NewAsync(revision.Get, func(ctx context.Context, _ int) (localBrowsers, error) {
		return detectBrowsers(ctx, root, shell), nil
	})
	view := browserSettingsView{root: root, resources: resources, open: open, local: local, state: state, rescan: rescan, change: change}
	settingsGroup(extensionInstallView)
	ui.Box().Style(s.Height(settingsRowInset))
	ui.Show(func() bool { return state().browserLoaded }, func() {
		adding := ui.NewSignal(false)
		hasSaved := func() bool { return len(state().browsers.Browsers) > 0 }
		ui.Show(hasSaved, func() {
			settingsGroup(func() { view.savedConnections(adding) })
			ui.Box().Style(s.Height(settingsRowInset))
		}, func() {
			settingsStatus(func() string { return settingsText("connectBrowserHelp") }, false)
		})
		picker := ui.Column().Style(s.Width(s.Fill))
		picker.Children(func() { view.browserPicker(hasSaved, adding) })
		ui.Watch(adding.Get, func(open, _ bool) {
			if open && hasSaved() {
				revealBrowserPanel(picker)
			}
		})
	}, func() {
		settingsLabel(func() string { return state().browserStatus }).Style(s.Padding(settingsRowInset))
	})
	settingsStatus(func() string { return state().browserError }, true)
}

type browserSetup struct {
	id      string
	editing bool
}

func (view browserSettingsView) browserPicker(hasSaved func() bool, adding *ui.Signal[bool]) {
	local := view.local
	selected := ui.NewSignal(browserSetup{})
	// A new profile can connect on its own. Reconnecting a known profile
	// or adding a different browser must not interrupt the current setup.
	ui.WatchFunc(func() []browserConnection { return view.state().browsers.Browsers }, func(current, previous []browserConnection) {
		choice := selected.Peek()
		if choice.editing {
			return
		}
		if len(current) == 0 {
			adding.Set(true)
			return
		}
		if !adding.Peek() {
			return
		}
		for _, c := range current {
			if !c.Connected || choice.id != "" && choice.id != c.Browser {
				continue
			}
			if !slices.ContainsFunc(previous, func(old browserConnection) bool { return old.ID == c.ID }) {
				adding.Set(false)
				return
			}
		}
	}, slices.Equal)
	prompt := func() string {
		if hasSaved() {
			return settingsText("addConnection")
		}
		return settingsText("connectBrowser")
	}
	ui.Row().Style(s.Width(s.Fill), s.Padding(0, uiSpacing, 0, uiInsetPanel)).Children(func() {
		trigger := ui.CollapsibleBase(adding).Trigger.Label(prompt).FocusRing(false).Style(s.Height(settingsControlHeight),
			s.Padding(0, settingsControlInset), s.Gap(settingsRowInset), s.Radius(settingsControlRadius))
		settingsButtonSurface(trigger, false).Children(func() {
			ui.Show(func() bool { return hasSaved() && !adding.Get() }, func() {
				ui.Icon(browserPlusIcon).Style(s.Width(16), s.Height(16))
			}, func() { browserChevron(adding.Get) })
			settingsLabel(prompt).Style(s.FontSize(settingsTextSize(12)), s.FontWeight(500))
		})
		ui.Box().Style(s.Grow(1))
		ui.Show(adding.Get, func() {
			browserIconAction("browserRecheck", settingsResetIcon).Disabled(func() bool { return ui.IsPending(func() { local.Get() }) }).OnClick(view.rescan)
		})
	})
	ui.Show(adding.Get, func() {
		ui.Column().Style(browserPanelStyle(), s.Padding(uiInsetPanel, 0, 0)).Children(func() {
			ui.OnCleanup(func() { selected.Set(browserSetup{}) })
			view.browserChoices(selected)
			ui.Show(func() bool { return hasSaved() && selected.Get() == (browserSetup{}) }, func() {
				browserNote(settingsText("installInProfile")).Style(s.Padding(uiInsetPanel, settingsRowInset))
			})
		})
	})
}

func (view browserSettingsView) browserChoices(selected *ui.Signal[browserSetup]) {
	local := view.local
	editor := func(app browser.Browser) {
		cancel := func() { selected.Set(browserSetup{id: app.ID}) }
		browserEditor(view.root, app, view.open, cancel, func(id string) {
			selected.Set(browserSetup{id: id})
			view.rescan()
		})
	}
	setup := func(app browser.Browser) {
		ui.Show(func() bool { return selected.Get().editing }, func() {
			editor(app)
		}, func() {
			if app.App != "" {
				browserSecondary("editBrowser").Style(s.AlignSelf(s.Start)).Label(settingsText("editBrowser") + " · " + app.Name).OnClick(func() {
					selected.Set(browserSetup{id: app.ID, editing: true})
				})
			}
			browserConnectView(view.resources, app.ID)
		})
	}
	available := ui.NewMemoFunc(func() []browser.Browser {
		saved := view.state().browsers.Browsers
		return slices.DeleteFunc(slices.Clone(local.Get().apps), func(app browser.Browser) bool {
			return slices.ContainsFunc(saved, func(c browserConnection) bool { return c.Browser == app.ID })
		})
	}, slices.Equal)
	settingsGroup(func() {
		ui.Loading(func() {
			browserStatus(settingsText("browserChecking")).Style(s.Padding(settingsRowInset))
		}, func() {
			ui.For(available, func(app browser.Browser) string { return app.ID }, func(app browser.Browser) {
				browserChoice(app, local, selected, func() { setup(app) })
			})
			ui.Show(func() bool { return local.Get().err != nil || len(local.Get().apps) == 0 }, func() {
				browserNote(func() string {
					if err := local.Get().err; err != nil {
						return settingsText("browserStatusUnavailable") + " · " + err.Error()
					}
					return settingsText("noDetectedBrowsers")
				}).Style(s.Padding(settingsRowInset))
			})
		})
		custom := browser.Browser{Family: browser.Chromium}
		browserChoice(custom, local, selected, func() { editor(custom) })
	})
}

func browserIconAction(key string, icon *ui.SVG) ui.Element {
	label := settingsText(key)
	button := ui.ButtonBase().Label(label).FocusRing(false).Style(s.Height(settingsControlHeight), s.Padding(0, settingsControlInset), s.Gap(uiSpacing), s.Radius(settingsControlRadius))
	settingsButtonSurface(button, false).Children(func() {
		ui.Icon(icon).Style(s.Width(14), s.Height(14))
		ui.Text(label).Style(s.FontSize(settingsTextSize(12)), s.SingleLine(true))
	})
	return button
}

func browserSecondary(key string) ui.Element {
	button := ui.Button(settingsText(key)).Style(s.Height(settingsControlHeight), s.Padding(0, settingsControlInset),
		s.FontSize(settingsTextSize(12)), s.Radius(settingsControlRadius), s.BorderWidth(0)).FocusRing(false)
	return settingsButtonSurface(button, false)
}

func browserNote[V ui.StringValue](text V) ui.Element {
	return ui.Text(text).Style(s.Width(s.Fill), s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextSecondary)))
}

func browserPanel(body func()) {
	panel := ui.Column().Style(browserPanelStyle(), s.Padding(uiSpacing, settingsRowInset, uiInsetReading, settingsRowInset+browserIconSize+uiInsetPanel), s.Gap(uiInsetPanel))
	panel.Children(body)
	ui.Watch(panel.Size().Get, func(size, previous ui.Size) {
		if size.Height <= previous.Height {
			return
		}
		if previous.Height == 0 {
			revealBrowserPanel(panel)
		} else {
			panel.ScrollIntoView(ui.ScrollIntoViewOptions{})
		}
	})
}

// Layout reports the full height before the disclosure finishes opening.
func revealBrowserPanel(panel ui.Element) {
	ui.OnCleanup(ui.Current().After(settingsControlTransition.Duration, func() {
		panel.ScrollIntoView(ui.ScrollIntoViewOptions{})
	}))
}

func browserPanelStyle() s.Attr {
	return s.Of(s.Width(s.Fill), ui.Animate(&ui.Transition{Animation: settingsControlTransition}), s.Enter(s.Collapse(true)), s.Exit(s.Collapse(true)))
}

func browserChoice(app browser.Browser, local *ui.Async[localBrowsers], selected *ui.Signal[browserSetup], setup func()) {
	choice := browserSetup{id: app.ID, editing: app.ID == ""}
	expanded := func() bool {
		active := selected.Get()
		return active != (browserSetup{}) && active.id == app.ID
	}
	name := settingsText("addBrowser")
	label := name
	if app.ID != "" {
		name = browserDisplayName(app.ID)
		label = settingsText("connectBrowser") + " · " + name
	}
	button := browserRow().Label(label).Expanded(expanded).OnClick(func() {
		if ui.Untrack(expanded) {
			selected.Set(browserSetup{})
		} else {
			selected.Set(choice)
		}
	})
	button.Children(func() {
		if app.ID == "" {
			ui.Icon(settingsBrowserIcon).Style(s.Width(browserIconSize), s.Height(browserIconSize), s.TextColor(settingsInk(settingsInkTextMuted)))
		} else {
			browserIcon(app.ID, local)
		}
		settingsLabel(name).Style(s.Grow(1), s.MinWidth(0), s.SingleLine(true))
		browserChevron(expanded)
	})
	ui.Show(expanded, func() { browserPanel(setup) })
}

type browserShell interface {
	InstalledApps() ([]mygo.InstalledApp, error)
	FileIcon(string, int) ([]byte, error)
}

type localBrowsers struct {
	apps  []browser.Browser
	icons map[string]*ui.Bitmap
	err   error
}

func detectBrowsers(ctx context.Context, root string, shell browserShell) localBrowsers {
	catalog, err := browser.Catalog(root)
	out := localBrowsers{err: err, icons: map[string]*ui.Bitmap{}}
	apps, err := shell.InstalledApps()
	if out.err == nil {
		out.err = err
	}
	paths := make(map[string]string)
	for _, app := range apps {
		if id := installedBrowserID(app); id != "" && paths[id] == "" {
			paths[id] = app.Path
		}
	}
	for _, b := range catalog {
		if ctx.Err() != nil {
			break
		}
		path := b.App
		if path == "" {
			path = paths[b.ID]
		}
		if path == "" {
			continue
		}
		if png, err := shell.FileIcon(path, 52); err == nil {
			out.icons[b.ID], _ = ui.DecodeBitmap(png)
		}
		out.apps = append(out.apps, b)
	}
	return out
}

func installedBrowserID(app mygo.InstalledApp) string {
	for _, name := range []string{app.ID, app.Name, strings.TrimSuffix(filepath.Base(app.Path), ".app")} {
		if id := browser.Identify(name).ID; id != "" {
			return id
		}
	}
	return ""
}

var browserPlusIcon = settingsIcon(`<path d="M5 12h14M12 5v14"/>`)
var browserChevronIcon = settingsIcon(`<path d="m9 6 6 6-6 6"/>`)
var browserExpandedIcon = settingsIcon(`<path d="m6 9 6 6 6-6"/>`)

func browserChevron(expanded func() bool) {
	ui.DynamicOn(expanded, func(open bool) {
		icon := browserChevronIcon
		if open {
			icon = browserExpandedIcon
		}
		ui.Icon(icon).Style(s.Width(16), s.Height(16), s.NoShrink(true), s.TextColor(settingsInk(settingsInkTextMuted)))
	})
}

func browserIcon(id string, local *ui.Async[localBrowsers]) {
	fallback := func() {
		ui.Icon(settingsBrowserIcon).Style(s.Width(browserIconSize), s.Height(browserIconSize), s.NoShrink(true))
	}
	ui.Loading(fallback, func() {
		ui.DynamicOn(func() *ui.Bitmap { return local.Get().icons[id] }, func(icon *ui.Bitmap) {
			if icon == nil {
				icon = browserStoreIcon(id)
			}
			if icon == nil {
				fallback()
			} else {
				ui.Image(icon).Style(s.Width(browserIconSize), s.Height(browserIconSize), s.NoShrink(true))
			}
		})
	})
}

const (
	browserRowHeight = 52
	browserIconSize  = 24
)

func browserRow() ui.Element {
	return ui.ButtonBase().Style(s.AlignSelf(s.Stretch), s.Height(browserRowHeight-2*uiSpacing), s.Margin(uiSpacing),
		s.Padding(0, settingsRowInset-uiSpacing), s.Gap(uiInsetPanel), s.Radius(settingsGroupRadius-uiSpacing), settingsControlFill(false))
}

func (view browserSettingsView) savedConnections(adding *ui.Signal[bool]) {
	state := view.state
	selected := ui.NewSignal("")
	close := func() { selected.Set("") }
	ui.Watch(adding.Get, func(open, _ bool) {
		if open {
			close()
		}
	})
	rows := func() []browserConnection { return state().browsers.Browsers }
	ui.ForStore(rows, func(c browserConnection) string { return c.ID }, func(item *ui.Store[browserConnection]) {
		id := item.Peek().ID
		expanded := func() bool { return selected.Get() == id }
		label := func() string { return state().browsers.label(item.Get()) }
		isDefault := func() bool { return state().browsers.Selected == id }
		status := func() string {
			switch {
			case isDefault() && !item.Get().Connected:
				return settingsText("browserDefaultOffline")
			case isDefault():
				return settingsText("browserDefault")
			case !item.Get().Connected:
				return settingsText("browserDisconnected")
			}
			return ""
		}
		button := browserRow().Label(func() string { return settingsText("manageConnection") + " · " + label() }).Expanded(expanded).OnClick(func() {
			if ui.Untrack(expanded) {
				close()
			} else {
				adding.Set(false)
				selected.Set(id)
			}
		})
		button.Description(status).Children(func() {
			browserIcon(item.Peek().Browser, view.local)
			settingsLabel(label).Style(s.MinWidth(0), s.SingleLine(true))
			ui.Show(expanded, func() {
				settingsHelp(func() string {
					c := item.Get()
					info := settingsText("browserDiagnostics") + " · " + c.ID[:min(8, len(c.ID))]
					if c.ExtensionVersion != "" {
						info += " · v" + c.ExtensionVersion
					}
					if c.Connected {
						info += "\n" + settingsText("browserConnected") + " · " + settingsText("disconnectBeforeRemoval")
					}
					return info
				})
			})
			ui.Box().Style(s.Grow(1))
			ui.Show(isDefault, func() {
				browserStatus(status).Tooltip(settingsText("browserDefaultHelp"))
			}, func() {
				ui.Show(func() bool { return !item.Get().Connected }, func() { browserStatus(status) })
			})
			browserChevron(expanded)
		})
		ui.Show(expanded, func() {
			browserPanel(func() { view.connectionEditor(item.Peek(), close) })
		})
	})
}

func browserConnectView(resources, browserID string) {
	started := ui.NewSignal(false)
	ui.Show(started.Get, func() {
		browserHostSetup(resources, browserID)
	}, func() {
		ui.Row().Style(s.Width(s.Fill), s.Gap(uiInsetPanel)).Children(func() {
			browserNote(settingsText("connectAfterInstall")).Style(s.Width(s.Fit), s.Grow(1), s.MinWidth(0))
			settingsAction(settingsText("browserConnect")).OnClick(func() { started.Set(true) })
		})
	})
}

func browserHostSetup(resources, browserID string) {
	attempt := ui.NewSignal(0)
	hint := ui.NewSignal("")
	ui.DynamicOn(attempt.Get, func(tries int) {
		retry := func() { hint.Set(""); attempt.Set(tries + 1) }
		ready := func() {
			ui.OnCleanup(ui.Current().After(30*time.Second, func() {
				hint.Set(locales.BrowserCheckExtension(mygo.App.Name()))
			}))
			ui.Row().Style(s.Width(s.Fill), s.MinHeight(settingsControlHeight), s.Gap(uiInsetPanel)).Children(func() {
				browserStatus(settingsText("browserWaiting")).Style(s.Grow(1))
				ui.Show(func() bool { return hint.Get() != "" }, func() { settingsAction(settingsText("retry")).OnClick(retry) })
			})
		}
		result := ui.NewAsync[int](nil, func(ctx context.Context, _ int) (bool, error) {
			err := registerBrowserHost(ctx, resources, browserID)
			return err == nil, err
		})
		ui.Errored(func(err error, _ func()) {
			ui.Row().Style(s.Width(s.Fill), s.MinHeight(settingsControlHeight), s.Gap(uiInsetPanel)).Children(func() {
				browserStatus(settingsText("browserSetupFailed")).Style(s.Grow(1), s.TextColor(s.Palette.Danger))
				settingsAction(settingsText("retry")).OnClick(retry)
				settingsAction(settingsText("browserDiagnostics")).OnClick(func() { hint.Set(err.Error()) })
			})
		}, func() {
			ui.Loading(func() {
				ui.Row().Style(s.MinHeight(settingsControlHeight)).Children(func() { browserStatus(settingsText("browserConfiguring")) })
			}, func() {
				ui.DynamicOn(result.Get, func(bool) { ready() })
			})
		})
	})
	ui.Show(func() bool { return hint.Get() != "" }, func() { browserNote(hint.Get).Role(ui.RoleStatus) })
}

func browserStatus[V ui.StringValue](text V) ui.Element {
	return ui.Text(text).Style(s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextMuted)), s.NoShrink(true)).Role(ui.RoleStatus)
}

const extensionReleases = "https://github.com/newsnext/newsnext/releases"

var extensionLinkIcon = settingsIcon(`<path d="M6 18 18 6M7 6h11v11"/>`)

//go:embed extension-stores/*.png
var storeIcons embed.FS

func extensionInstallView() {
	c := ui.Current()
	ui.Row().Style(s.Width(s.Fill), s.MinHeight(browserRowHeight), s.Padding(settingsRowInset), s.Gap(uiSpacing)).Children(func() {
		settingsLabel(settingsText("installExtension")).Style(s.Grow(1))
		// Keep unpublished store links disabled until their listings are available.
		for _, store := range []struct{ id, name, url string }{
			{"chrome", "Chrome", ""},
			{"edge", "Edge", ""},
			{"firefox", "Firefox", ""},
		} {
			button := ui.ButtonBase().FocusRing(false).Label(settingsText("installExtension")+" · "+locales.ExtensionStore(store.name)).
				Style(s.Height(settingsControlHeight), s.Radius(settingsControlRadius), s.Padding(0, uiSpacing), s.Gap(uiSpacing))
			if store.url == "" {
				button.Disabled(true).Tooltip(settingsText("extensionStoreUnavailable"))
			} else {
				button.OnClick(func() { c.OpenURL(store.url) })
			}
			settingsButtonSurface(button, false).Children(func() {
				if icon := browserStoreIcon(store.id); icon != nil {
					ui.Image(icon).Style(s.Width(16), s.Height(16), s.NoShrink(true))
				}
				settingsLabel(store.name).Style(s.FontSize(settingsTextSize(12)), s.SingleLine(true))
			})
		}
		link := ui.ButtonBase().FocusRing(false).Label(settingsText("installExtension")+" · GitHub Releases").Tooltip(settingsText("extensionPackageHint")).
			Style(s.Height(settingsControlHeight), s.Radius(settingsControlRadius), s.Padding(0, settingsControlInset), s.Gap(uiSpacing)).
			OnClick(func() { c.OpenURL(extensionReleases) })
		settingsButtonSurface(link, true).Children(func() {
			ui.Text("GitHub Releases").Style(s.FontSize(settingsTextSize(12)), s.FontWeight(500), s.SingleLine(true))
			ui.Icon(extensionLinkIcon).Style(s.Width(14), s.Height(14))
		})
	})
}

func browserStoreIcon(id string) *ui.Bitmap {
	data, err := storeIcons.ReadFile("extension-stores/" + id + ".png")
	if err != nil {
		return nil
	}
	icon, _ := ui.DecodeBitmap(data)
	return icon
}
