package app

import (
	"errors"

	"github.com/MoeForge/moego/json"
	"github.com/egoist/mygo"
	"github.com/egoist/mygo/i18n"
	"newsnext/desktop/internal/app/locales"
)

type collectionFailure struct {
	CardID string `json:"cardId"`
	FeedID string `json:"feedId"`
}

type notificationDefinition struct {
	id             string
	title          string
	description    string
	defaultEnabled bool
	event          string
	message        func(json.RawMessage) (mygo.NotificationOptions, error)
}

// Declare each desktop notification here. Settings and delivery share this catalog.
var notificationCatalog = []notificationDefinition{
	{
		id:             "collectionFailure",
		title:          "collectionFailedTitle",
		description:    "collectionFailedDescription",
		defaultEnabled: true,
		event:          "collection.failed",
		message: func(payload json.RawMessage) (mygo.NotificationOptions, error) {
			var failure collectionFailure
			if err := json.Unmarshal(payload, &failure); err != nil {
				return mygo.NotificationOptions{}, err
			}
			if failure.CardID == "" || failure.FeedID == "" {
				return mygo.NotificationOptions{}, errors.New("Invalid collection failure notification")
			}
			return mygo.NotificationOptions{
				ID:    "collection:" + failure.CardID,
				Group: "collection-failures",
				Body:  locales.Catalog.Format(i18n.Locale(), "collectionFailedBody", map[string]any{"feed": failure.FeedID}),
			}, nil
		},
	},
	{
		id:             "browserOffline",
		title:          "browserExtensionOfflineTitle",
		description:    "browserExtensionOfflineDescription",
		defaultEnabled: true,
		event:          "browser.offline",
		message: func(json.RawMessage) (mygo.NotificationOptions, error) {
			return mygo.NotificationOptions{
				ID:   "browser-extension-offline",
				Body: locales.BrowserExtensionOfflineBody(),
			}, nil
		},
	},
}
