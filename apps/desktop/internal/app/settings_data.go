package app

import (
	"context"
	"errors"
	"io"
	"os"
	"time"

	"github.com/MoeForge/moego/json"
	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
)

func (s *nativeSettings) dataView(c *ui.Context) {
	settingsHeading(c, "importExport")
	settingsGroup(c, func() {
		ui.Column(c).FillWidth().Padding(12).Gap(10).Children(func() {
			ui.Text(c, settingsText("importExportDescription")).FontSize(settingsTextSize(c, 12)).TextColor(settingsInk(c, settingsInkTextFaint)).Wrap().FillWidth()
			settingsCheckbox(c, "settings", &s.exportSettings)
			ui.Text(c, settingsText("settingsDataDescription")).FontSize(settingsTextSize(c, 12)).TextColor(settingsInk(c, settingsInkTextFaint)).Wrap().FillWidth()
			settingsCheckbox(c, "boards", &s.exportBoards)
			ui.Text(c, settingsText("boardsDataDescription")).FontSize(settingsTextSize(c, 12)).TextColor(settingsInk(c, settingsInkTextFaint)).Wrap().FillWidth()
			ui.Row(c).Gap(8).Children(func() {
				if settingsAction(c, settingsText("exportSelected")).Disabled(!s.exportSettings && !s.exportBoards).Clicked() {
					s.transfer(false)
				}
				if settingsAction(c, settingsText("importSelected")).Disabled(!s.exportSettings && !s.exportBoards).Clicked() {
					s.transfer(true)
				}
			})
		})
	})
	settingsHeading(c, "localFiles")
	settingsGroup(c, func() {
		settingsRow(c, "configurationFolder", "", func() {
			if settingsAction(c, settingsText("open")).Clicked() {
				go s.openFolder("configuration")
			}
		})
		settingsRow(c, "logs", "", func() {
			if settingsAction(c, settingsText("open")).Clicked() {
				go s.openFolder("logs")
			}
		})
	})
	settingsHeading(c, "clearData")
	settingsGroup(c, func() {
		settingsRow(c, "clearAllData", "clearDataDescription", func() {
			if settingsAction(c, settingsText("clearAllData")).TextColor(c.Theme().Danger).Clicked() {
				s.clearData()
			}
		})
	})
}
func (s *nativeSettings) openFolder(folder string) {
	err := s.app.openSettingsFolder(folder)
	if err != nil {
		settingsMain(func() {
			if s.app.settings == s {
				s.error = err.Error()
				s.app.invalidateSettings()
			}
		})
	}
}
func (s *nativeSettings) transfer(importing bool) {
	slices := []string{}
	if s.exportSettings {
		slices = append(slices, "settings")
	}
	if s.exportBoards {
		slices = append(slices, "boards")
	}
	parent := s.app.settingsWindow
	var state settingsSnapshot
	applied := false
	s.run(func(ctx context.Context, rpc nativeRPC) error {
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
		if applied && state.Data.BoardOrder == nil {
			s.receiveSettings(state)
		} else if applied {
			s.app.receiveNativeSettings(state, false)
		}
	})
}
func (s *nativeSettings) clearData() {
	parent := s.app.settingsWindow
	var state settingsSnapshot
	applied := false
	s.run(func(ctx context.Context, rpc nativeRPC) error {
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
			s.app.receiveNativeSettings(state, false)
		}
	})
}
