package app

import (
	"context"
	"errors"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
)

func (s *nativeSettings) notificationsView(c *ui.Context) {
	a := s.app
	settingsGroup(c, func() {
		for _, definition := range notificationCatalog {
			settingsToggle(c, definition.title, definition.description, a.notificationEnabled(definition), false, func(enabled bool) {
				s.notificationError = ""
				if err := a.setNotificationEnabled(definition.id, enabled); err != nil {
					s.notificationError = err.Error()
				}
			})
		}
		settingsRow(c, "notificationTest", "", func() {
			if settingsAction(c, settingsText("sendNotificationTest")).Disabled(s.notificationTestCancel != nil).Clicked() {
				s.testNotification()
			}
		})
	})
	ui.Text(c, settingsText("notificationDescription")).FillWidth().Wrap().FontSize(settingsTextSize(c, 12)).TextColor(settingsInk(c, settingsInkTextFaint)).Padding(10)
	if s.notificationError != "" {
		ui.Text(c, s.notificationError).FillWidth().Wrap().FontSize(settingsTextSize(c, 13)).TextColor(c.Theme().Danger).Role(ui.RoleStatus)
	}
}

func (s *nativeSettings) testNotification() {
	if s.app.quitting || s.app.ctx == nil || s.notificationTestCancel != nil {
		return
	}
	ctx, cancel := context.WithCancel(s.app.ctx)
	s.notificationTestCancel, s.notificationError = cancel, ""
	options := mygo.NotificationOptions{ID: "notification-test", Title: "NewsNext", Body: settingsText("notificationTestBody")}
	go func() {
		err := showSystemNotification(ctx, options)
		settingsMain(func() {
			defer cancel()
			if ctx.Err() != nil || s.app.settings != s {
				return
			}
			s.notificationTestCancel = nil
			if errors.Is(err, mygo.ErrNotificationsDenied) {
				s.notificationError = settingsText("notificationPermissionDenied")
			} else if err != nil {
				s.notificationError = err.Error()
			}
			s.app.invalidateSettings()
		})
	}()
}

func (s *nativeSettings) stopNotificationTest() {
	if s.notificationTestCancel != nil {
		s.notificationTestCancel()
		s.notificationTestCancel = nil
	}
}
