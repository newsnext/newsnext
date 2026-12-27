package app

import (
	"context"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

func (settings *nativeSettings) dataView() {
	settings.storageView()
	settingsHeading("manualTransfer")
	settingsGroup(func() {
		settingsRow("configurationFolder", "migrationHelp", func() {
			settingsAction(settingsText("open")).OnClick(func() { go settings.openFolder(settings.app.root, nil) })
		})
	})
	settingsHeading("clearData")
	settingsGroup(func() {
		settingsResetRow(settings.clearData)
	})
}

var settingsConfirmIcon = settingsIcon(`<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>`)

func settingsResetRow(confirm func()) {
	ui.Row().Key("clearAllData").Style(s.Width(s.Fill), s.Padding(settingsRowInset), s.Gap(settingsRowInset)).Children(func() {
		ui.Column().Style(s.Grow(1), s.MinWidth(0), s.Gap(uiSpacing)).Children(func() {
			settingsLabel(settingsText("clearAllData"))
			ui.Text(settingsText("clearDataDescription")).Style(s.Width(s.Fill), s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextMuted)))
		})
		settingsConfirmAction("resetAction", "confirmClear", settingsResetIcon, confirm)
	})
}

func settingsConfirmAction(action, confirmation string, icon *ui.SVG, confirm func()) {
	c := ui.Current()
	armed := ui.NewSignal(false)
	label := func() string {
		if armed.Get() {
			return settingsText(confirmation)
		}
		return settingsText(action)
	}
	button := ui.ButtonBase().Label(label).FocusRing(false).Style(s.NoShrink(true), s.Height(settingsControlHeight), s.Padding(0, settingsControlInset),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(uiSpacing), s.Radius(settingsControlRadius), s.BorderWidth(0))
	settingsButtonSurface(button, true).Style(s.Dynamic(func() s.Attr {
		if !armed.Get() {
			return s.Attr{}
		}
		danger := c.Theme().Danger
		return s.Of(s.TextColor(danger), s.Background(danger.Alpha(.12)), s.Hover(s.Background(danger.Alpha(.2)), s.TextColor(danger)))
	})).Children(func() {
		ui.Show(func() bool { return armed.Get() || icon != nil }, func() {
			ui.Icon(func() *ui.SVG {
				if armed.Get() {
					return settingsConfirmIcon
				}
				return icon
			}).Style(s.Width(14), s.Height(14))
		})
		ui.Text(label).Style(s.FontSize(settingsTextSize(12)), s.FontWeight(500))
	})
	var armedAt time.Time
	button.OnClick(func() {
		if armed.Peek() {
			// A rapid double-click must not consume both steps.
			if c.Now().Sub(armedAt) < 350*time.Millisecond {
				return
			}
			armed.Set(false)
			confirm()
			return
		}
		armedAt = c.Now()
		button.Focus()
		armed.Set(true)
	}).OnFocus(func(on bool) {
		if !on {
			armed.Set(false)
		}
	}).OnKey(func(event ui.KeyEvent) bool {
		if event.Key == ui.KeyEscape && armed.Peek() {
			armed.Set(false)
			return true
		}
		return false
	})
	ui.Effect(func() {
		if armed.Get() {
			ui.OnCleanup(c.After(3*time.Second, func() { armed.Set(false) }))
		}
	})
	ui.Watch(c.WindowActive().Get, func(active, _ bool) {
		if !active {
			armed.Set(false)
		}
	})
}

func (settings *nativeSettings) clearData() {
	var state settingsSnapshot
	settings.run(func(ctx context.Context, rpc nativeRPC) error {
		if err := rpc.call(ctx, "app.invalidateFeedRequests", settingsObject{}, nil); err != nil {
			return err
		}
		return rpc.call(ctx, "app.resetData", settingsObject{"boardName": settingsText("myBoard")}, &state)
	}, func() {
		settings.app.receiveNativeSettings(state, false)
		settings.loadStorage()
	})
}
