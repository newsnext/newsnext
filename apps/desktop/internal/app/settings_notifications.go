package app

import (
	"context"
	"errors"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

func (settings *nativeSettings) notificationsView() {
	a := settings.app
	settingsGroup(func() {
		for _, definition := range notificationCatalog {
			settingsToggle(definition.title, definition.description, func() bool { return settings.notifications.Get()[definition.id] }, nil, func(enabled bool) {
				settings.notificationError.Set("")
				if err := a.setNotificationEnabled(definition.id, enabled); err != nil {
					settings.notificationError.Set(err.Error())
				}
				settings.notifications.Set(settingsNotificationValues(a))
			})
		}
		settingsRow("notificationTest", "", func() {
			settingsAction(settingsText("sendNotificationTest")).Disabled(settings.notificationPending).OnClick(func() {
				settings.testNotification()
			})
		})
	})
	ui.Text(settingsText("notificationDescription")).Style(s.Width(s.Fill), s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextFaint)), s.Padding(settingsRowInset))
	settingsStatus(settings.notificationError.Get, true)
}

func (settings *nativeSettings) testNotification() {
	if settings.app.quitting || settings.app.ctx == nil || settings.notificationTestCancel != nil {
		return
	}
	ctx, cancel := context.WithCancel(settings.app.ctx)
	settings.notificationTestCancel = cancel
	settings.notificationPending.Set(true)
	settings.notificationError.Set("")
	options := mygo.NotificationOptions{ID: "notification-test", Title: "NewsNext", Body: settingsText("notificationTestBody")}
	go func() {
		err := showSystemNotification(ctx, options)
		settingsMain(func() {
			defer cancel()
			if ctx.Err() != nil || settings.app.settings != settings {
				return
			}
			settings.notificationTestCancel = nil
			settings.notificationPending.Set(false)
			if errors.Is(err, mygo.ErrNotificationsDenied) {
				settings.notificationError.Set(settingsText("notificationPermissionDenied"))
			} else if err != nil {
				settings.notificationError.Set(err.Error())
			}
		})
	}()
}

func (settings *nativeSettings) stopNotificationTest() {
	if settings.notificationTestCancel != nil {
		settings.notificationTestCancel()
		settings.notificationTestCancel = nil
		settings.notificationPending.Set(false)
	}
}

func settingsNotificationValues(a *desktopApp) map[string]bool {
	values := make(map[string]bool, len(notificationCatalog))
	for _, definition := range notificationCatalog {
		values[definition.id] = a.notificationEnabled(definition)
	}
	return values
}
