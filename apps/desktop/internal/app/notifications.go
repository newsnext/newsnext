package app

import (
	"context"
	"fmt"
	"os"

	"github.com/MoeForge/moego/json"
	"github.com/egoist/mygo"
)

var showSystemNotification = func(ctx context.Context, options mygo.NotificationOptions) error {
	return mygo.NewNotification(options).ShowContext(ctx)
}

// Delivery uses the shell session, so closing Settings or the main window has no effect.
// MyGo owns authorization and requests permission on the first delivery.
func (a *desktopApp) notifyEvent(s *nativeConnectionsSession, definition notificationDefinition, payload json.RawMessage) {
	if s.ctx.Err() != nil {
		return
	}
	var options mygo.NotificationOptions
	var err error
	appMain(func() {
		if a.quitting || a.connections != s || s.ctx.Err() != nil || !a.notificationEnabled(definition) {
			return
		}
		options, err = definition.message(payload)
		if options.Title == "" {
			options.Title = settingsText(definition.title)
		}
	})
	if err != nil {
		fmt.Fprintln(os.Stderr, "Notification:", err)
		return
	}
	if options.ID == "" {
		return
	}
	if err := showSystemNotification(s.ctx, options); err != nil && s.ctx.Err() == nil {
		fmt.Fprintln(os.Stderr, "Notification:", err)
	}
}
