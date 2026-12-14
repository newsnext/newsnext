package app

import (
	"context"
	"errors"
	"io"
	"os"
	"time"

	"github.com/MoeForge/moego/json"
	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

func (settings *nativeSettings) dataView() {
	settings.storageView()
	settingsHeading("importExport")
	settingsGroup(func() {
		ui.Column().Style(s.Width(s.Fill), s.Padding(12), s.Gap(10)).Children(func() {
			ui.Text(settingsText("importExportDescription")).Style(s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextFaint)), s.Width(s.Fill))
			settingsCheckbox("settings", settings.exportSettings)
			ui.Text(settingsText("settingsDataDescription")).Style(s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextFaint)), s.Width(s.Fill))
			settingsCheckbox("boards", settings.exportBoards)
			ui.Text(settingsText("boardsDataDescription")).Style(s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextFaint)), s.Width(s.Fill))
			ui.Row().Style(s.Gap(8)).Children(func() {
				settingsAction(settingsText("exportSelected")).Disabled(func() bool { return !settings.exportSettings.Get() && !settings.exportBoards.Get() }).OnClick(func() {
					settings.transfer(false)
				})
				settingsAction(settingsText("importSelected")).Disabled(func() bool { return !settings.exportSettings.Get() && !settings.exportBoards.Get() }).OnClick(func() {
					settings.transfer(true)
				})
			})
		})
	})
	settingsHeading("localFiles")
	settingsGroup(func() {
		settingsRow("configurationFolder", "", func() {
			settingsAction(settingsText("open")).OnClick(func() {
				go settings.openFolder("configuration")
			})
		})
		settingsRow("logs", "", func() {
			settingsAction(settingsText("open")).OnClick(func() {
				go settings.openFolder("logs")
			})
		})
	})
	settingsHeading("clearData")
	settingsGroup(func() {
		settingsRow("clearAllData", "clearDataDescription", func() {
			settingsAction(settingsText("clearAllData")).Style(s.TextColor(s.Palette.Danger)).OnClick(func() {
				settings.clearData()
			})
		})
	})
}
func (settings *nativeSettings) openFolder(folder string) {
	err := settings.app.openSettingsFolder(folder)
	if err != nil {
		settingsMain(func() {
			if settings.app.settings == settings {
				settings.error.Set(err.Error())
			}
		})
	}
}
func (settings *nativeSettings) transfer(importing bool) {
	slices := []string{}
	if settings.exportSettings.Peek() {
		slices = append(slices, "settings")
	}
	if settings.exportBoards.Peek() {
		slices = append(slices, "boards")
	}
	parent := settings.app.settingsWindow
	var state settingsSnapshot
	applied := false
	settings.run(func(ctx context.Context, rpc nativeRPC) error {
		if importing {
			files, err := mygo.Dialog.Open(mygo.OpenDialogOptions{Parent: parent, Title: settingsText("importSelected"), Filters: []mygo.FileFilter{{Name: "JSON", Extensions: []string{"json"}}}})
			if err != nil {
				return err
			}
			if len(files) == 0 {
				return nil
			}
			if err = ctx.Err(); err != nil {
				return err
			}
			file, err := os.Open(files[0])
			if err != nil {
				return err
			}
			defer file.Close()
			data, err := io.ReadAll(io.LimitReader(file, (64<<20)+1))
			if err != nil {
				return err
			}
			if len(data) > 64<<20 {
				return errors.New("Data file exceeds 64 MiB")
			}
			var envelope settingsObject
			if err = json.Unmarshal(data, &envelope); err != nil {
				return errors.New(settingsText("invalidDataFile"))
			}
			err = rpc.call(ctx, "app.importData", settingsObject{"slices": slices, "file": envelope}, &state)
			applied = err == nil
			return err
		}
		path, err := mygo.Dialog.Save(mygo.SaveDialogOptions{Parent: parent, Title: settingsText("exportSelected"), DefaultPath: "newsnext-data-" + time.Now().Format("2006-01-02") + ".json", Filters: []mygo.FileFilter{{Name: "JSON", Extensions: []string{"json"}}}})
		if err != nil || path == "" {
			return err
		}
		if err = ctx.Err(); err != nil {
			return err
		}
		var data settingsObject
		if err = rpc.call(ctx, "app.exportData", settingsObject{"slices": slices}, &data); err != nil {
			return err
		}
		encoded, err := json.MarshalIndent(data, "", "  ")
		if err != nil {
			return err
		}
		return os.WriteFile(path, append(encoded, '\n'), 0600)
	}, func() {
		if applied {
			settings.app.receiveNativeSettings(state, state.Data.BoardOrder == nil)
			settings.loadStorage()
		}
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
