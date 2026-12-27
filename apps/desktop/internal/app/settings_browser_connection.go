package app

import (
	"slices"
	"strings"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	"newsnext/server/runtime/browser"
)

func (view browserSettingsView) connectionEditor(c browserConnection, close func()) {
	state := view.state
	app := ui.NewMemo(func() browser.Browser {
		// Don't reopen a stale custom browser while a saved change is being rescanned.
		if ui.IsPending(func() { view.local.Get() }) {
			return browser.Browser{}
		}
		for _, b := range view.local.Get().apps {
			if b.ID == c.Browser {
				return b
			}
		}
		return browser.Browser{}
	})
	locked := func() bool { return state().browsers.Readonly || state().browserBusy }
	online := func() bool { return state().browsers.connected(c.ID) }
	run := func(method string, params settingsObject) {
		params["browserConnectionId"] = c.ID
		view.change(method, params)
		close()
	}
	action := ui.NewSignal("")
	back := func() { action.Set("") }
	name := ui.NewSignal(c.Name)
	editing := func() bool { return strings.TrimSpace(name.Get()) != c.Name }
	ui.DynamicOn(action.Get, func(step string) {
		switch step {
		case "edit":
			browserEditor(view.root, app.Peek(), view.open, back, func(string) {
				view.rescan()
				back()
			})
		case "reconnect":
			ui.Watch(online, func(ready, _ bool) {
				if ready {
					close()
				}
			})
			browserNote(settingsText("reconnectHelp"))
			browserHostSetup(view.resources, c.Browser)
			ui.Row().Style(s.Width(s.Fill), s.Justify(s.End)).Children(func() {
				settingsSecondary("back").OnClick(back)
			})
		case "relink":
			choices := ui.NewMemoFunc(func() []settingsChoice {
				var list []settingsChoice
				connections := state().browsers
				for _, other := range connections.Browsers {
					if other.Browser == c.Browser && other.ID != c.ID && other.Connected {
						list = append(list, settingsChoice{value: other.ID, label: connections.label(other)})
					}
				}
				return list
			}, slices.Equal)
			replacement := ui.NewSignal("")
			available := func() bool { return len(choices.Get()) > 0 }
			ui.Show(available, func() {
				settingsLabel(settingsText("chooseReplacement"))
				ui.Column().Style(s.Width(s.Fill), s.Gap(uiSpacing)).Role(ui.RoleRadioGroup).Label(settingsText("chooseReplacement")).Children(func() {
					ui.For(choices, func(other settingsChoice) string { return other.value }, func(other settingsChoice) {
						ui.Radio(replacement, other.value, other.label).Label(settingsText("chooseReplacement") + " · " + other.label)
					})
				})
				browserNote(settingsText("confirmRelinkHelp"))
			}, func() {
				browserNote(settingsText("relinkHelp"))
			})
			ui.Row().Style(s.Width(s.Fill), s.Gap(uiInsetPanel)).Children(func() {
				ui.Box().Style(s.Grow(1))
				settingsSecondary("back").OnClick(back)
				ui.Show(available, func() {
					settingsAction(settingsText("confirmRelink")).Disabled(func() bool {
						return locked() || online() || !state().browsers.connected(replacement.Get())
					}).OnClick(func() {
						run("app.relinkBrowserConnection", settingsObject{"replacementId": replacement.Peek()})
					})
				})
			})
		case "remove":
			needsDefault := func() bool {
				browsers := state().browsers
				return browsers.Selected == c.ID && len(browsers.Browsers) > 1
			}
			browserNote(func() string {
				if needsDefault() {
					return settingsText("changeDefaultBeforeRemoval")
				}
				return settingsText("removeConnectionHelp")
			})
			ui.Row().Style(s.Width(s.Fill), s.Gap(uiInsetPanel), s.Justify(s.End)).Children(func() {
				settingsSecondary("cancel").OnClick(back)
				settingsAction(settingsText("confirmRemoveBrowser")).Disabled(func() bool { return locked() || online() || needsDefault() }).OnClick(func() {
					run("app.removeBrowserConnection", settingsObject{})
				})
			})
		default:
			ui.Row().Style(s.Width(s.Fill), s.Gap(uiInsetPanel)).Children(func() {
				settingsLabel(settingsText("connectionName"))
				settingsField("connectionName", name).Placeholder(settingsText("connectionNameHint")).Style(s.MinWidth(0), s.Grow(1)).Disabled(locked)
				ui.Show(editing, func() {
					settingsSecondary("cancel").OnClick(func() { name.Set(c.Name) })
					settingsAction(settingsText("saveBrowser")).Disabled(locked).OnClick(func() {
						run("app.renameBrowserConnection", settingsObject{"name": strings.TrimSpace(name.Peek())})
					})
				}, func() {
					ui.Show(online, func() {
						ui.Show(func() bool { return state().browsers.Selected != c.ID }, func() {
							settingsAction(settingsText("setDefaultBrowser")).Tooltip(settingsText("browserDefaultHelp")).Disabled(locked).OnClick(func() {
								run("app.selectBrowser", settingsObject{})
							})
						})
					}, func() {
						settingsAction(settingsText("reconnectBrowser")).Disabled(locked).OnClick(func() { action.Set("reconnect") })
					})
				})
			})
			ui.Show(func() bool { return !editing() && (!online() || app.Get().App != "") }, func() {
				ui.Row().Style(s.AlignSelf(s.Stretch), s.MarginX(-settingsControlInset), s.Wrap(true), s.Gap(uiSpacing)).Children(func() {
					ui.Loading(func() {}, func() {
						ui.Show(func() bool { return app.Get().App != "" }, func() {
							settingsSecondary("editBrowser").Label(settingsText("editBrowser") + " · " + c.Browser).OnClick(func() { action.Set("edit") })
						})
					})
					ui.Box().Style(s.Grow(1))
					ui.Show(func() bool { return !online() }, func() {
						ui.Row().Style(s.Gap(uiSpacing)).Children(func() {
							settingsSecondary("relinkConnection").Tooltip(settingsText("relinkHint")).Disabled(locked).OnClick(func() { action.Set("relink") })
							settingsSecondary("removeConnection").Disabled(locked).OnClick(func() { action.Set("remove") })
						})
					})
				})
			})
		}
	})
}
