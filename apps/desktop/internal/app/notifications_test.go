package app

import (
	"context"
	"testing"

	"github.com/MoeForge/moego/json"
	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
)

func TestCollectionNotificationsRespectSwitchAndSession(t *testing.T) {
	previousShow, previousMain := showSystemNotification, appMain
	t.Cleanup(func() { showSystemNotification, appMain = previousShow, previousMain })
	appMain = func(fn func()) { fn() }
	var delivered []mygo.NotificationOptions
	showSystemNotification = func(_ context.Context, options mygo.NotificationOptions) error {
		delivered = append(delivered, options)
		return nil
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	s := &nativeConnectionsSession{ctx: ctx}
	a := &desktopApp{connections: s}
	failure, _ := json.Marshal(collectionFailure{CardID: "card", FeedID: "rss:feed"})
	definition := notificationCatalog[0]
	a.notifyEvent(s, definition, failure)
	if len(delivered) != 1 || delivered[0].ID != "collection:card" || delivered[0].Title == "" || delivered[0].Body == "" {
		t.Fatalf("Missing notification: %+v", delivered)
	}
	offline := json.RawMessage(`{}`)
	offlineDefinition := notificationCatalog[1]
	a.notifyEvent(s, offlineDefinition, offline)
	if len(delivered) != 2 || delivered[1].ID != "browser-extension-offline" ||
		delivered[1].Title != settingsText("browserExtensionOfflineTitle") ||
		delivered[1].Body != settingsText("browserExtensionOfflineBody") {
		t.Fatalf("Missing browser-offline notification: %+v", delivered)
	}
	a.notificationPreferences = map[string]bool{definition.id: false, offlineDefinition.id: false}
	a.notifyEvent(s, definition, failure)
	a.notifyEvent(s, offlineDefinition, offline)
	if len(delivered) != 2 {
		t.Fatal("Disabled notification reached the operating system")
	}
	a.notificationPreferences[definition.id] = true
	a.notificationPreferences[offlineDefinition.id] = true
	a.connections = &nativeConnectionsSession{ctx: t.Context()}
	a.notifyEvent(s, definition, failure)
	a.connections = s
	cancel()
	a.notifyEvent(s, offlineDefinition, offline)
	if len(delivered) != 2 {
		t.Fatal("Stale or canceled session delivered a notification")
	}
}

func TestNotificationsSettingsAvailableWithoutBackend(t *testing.T) {
	a := settingsTest(t)
	a.settingsTab = "notifications"
	s := newNativeSettings(a)
	tester := ui.NewTester(s.view, 760, 560)
	t.Cleanup(tester.Close)
	if !tester.HasText(settingsText("collectionFailedTitle")) {
		t.Fatal("Notification choices depend on shared settings loading")
	}
	if !validSettingsTab("notifications") {
		t.Fatal("Notification deep link is unavailable")
	}
}

func TestNotificationDeclarationsDriveSettingsAndPersistChoices(t *testing.T) {
	a := settingsTest(t)
	a.root = t.TempDir()
	a.settingsTab = "notifications"
	s := newNativeSettings(a)
	tester := ui.NewTester(s.view, 760, 560)
	t.Cleanup(tester.Close)
	for _, definition := range notificationCatalog {
		if !tester.HasText(settingsText(definition.title)) {
			t.Fatalf("Declaration %s is missing from Settings", definition.id)
		}
		bounds, ok := tester.Find(settingsText(definition.title))
		if !ok {
			t.Fatal("Missing notification control")
		}
		tester.ClickAt(ui.Point{X: 708, Y: bounds.Y + bounds.H/2})
		if a.notificationEnabled(definition) == definition.defaultEnabled {
			t.Fatal("Toggle did not change the declared notification")
		}
	}
	restored := &desktopApp{root: a.root}
	if err := restored.loadNotificationPreferences(); err != nil {
		t.Fatal(err)
	}
	for _, definition := range notificationCatalog {
		if restored.notificationEnabled(definition) != a.notificationEnabled(definition) {
			t.Fatal("Notification choice did not persist")
		}
	}
	if err := a.setNotificationEnabled("missing", false); err == nil {
		t.Fatal("Unknown notification was saved")
	}
}

func TestNotificationTestHandlesPendingAuthorizationAndCancellation(t *testing.T) {
	previousShow, previousMain := showSystemNotification, settingsMain
	t.Cleanup(func() { showSystemNotification, settingsMain = previousShow, previousMain })
	callbacks := make(chan func(), 2)
	settingsMain = func(fn func()) { callbacks <- fn }
	delivered := make(chan mygo.NotificationOptions, 2)
	reply := make(chan error)
	showSystemNotification = func(ctx context.Context, options mygo.NotificationOptions) error {
		delivered <- options
		select {
		case err := <-reply:
			return err
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	a := settingsTest(t)
	a.ctx, a.settingsTab = t.Context(), "notifications"
	a.notificationPreferences = map[string]bool{notificationCatalog[0].id: false}
	s := newNativeSettings(a)
	a.settings = s
	tester := ui.NewTester(s.view, 760, 560)
	t.Cleanup(tester.Close)
	if err := tester.Click(settingsText("sendNotificationTest")); err != nil {
		t.Fatal(err)
	}
	options := <-delivered
	if options.ID != "notification-test" || options.Body != settingsText("notificationTestBody") {
		t.Fatalf("Missing test content: %+v", options)
	}
	s.testNotification()
	select {
	case <-delivered:
		t.Fatal("Pending authorization allowed a second delivery")
	default:
	}
	reply <- mygo.ErrNotificationsDenied
	(<-callbacks)()
	tester.Frame()
	if s.notificationTestCancel != nil || !tester.HasText(settingsText("notificationPermissionDenied")) {
		t.Fatal("Permission denial did not show a retryable inline error")
	}
	if err := tester.Click(settingsText("sendNotificationTest")); err != nil {
		t.Fatal(err)
	}
	<-delivered
	s.stopNotificationTest()
	(<-callbacks)()
	if s.notificationError.Peek() != "" || s.notificationTestCancel != nil {
		t.Fatal("Canceled delivery changed Settings or remained pending")
	}
}
