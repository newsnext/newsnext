package app

import (
	"context"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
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
		settingsRow("clearAllData", "clearDataDescription", func() {
			settingsAction(settingsText("clearAllData")).Style(s.TextColor(s.Palette.Danger)).OnClick(settings.clearData)
		})
	})
}

func (settings *nativeSettings) clearData() {
	parent := settings.app.settingsWindow
	var state settingsSnapshot
	applied := false
	settings.run(func(ctx context.Context, rpc nativeRPC) error {
		index, err := mygo.Dialog.Message(mygo.MessageOptions{Parent: parent, Type: mygo.MessageWarning, Title: settingsText("clearAllData"), Message: settingsText("clearDataDescription"), Buttons: []string{settingsText("cancel"), settingsText("confirmClear")}, DefaultButton: 0, CancelButton: 0, DestructiveButtons: []int{1}})
		if err != nil || index.Button != 1 {
			return err
		}
		if err = ctx.Err(); err != nil {
			return err
		}
		if err = rpc.call(ctx, "app.invalidateFeedRequests", settingsObject{}, nil); err != nil {
			return err
		}
		err = rpc.call(ctx, "app.resetData", settingsObject{"boardName": settingsText("myBoard")}, &state)
		applied = err == nil
		return err
	}, func() {
		if applied {
			settings.app.receiveNativeSettings(state, false)
			settings.loadStorage()
		}
	})
}
