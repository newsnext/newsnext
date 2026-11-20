package app

import (
	"errors"
	"maps"
	"os"
	"path/filepath"
	"slices"

	"github.com/MoeForge/moego/json"
)

// Notification choices are device preferences alongside OS notification permission.
// Keep them outside portable Workspace exports, like login/startup preferences.
func (a *desktopApp) loadNotificationPreferences() error {
	data, err := os.ReadFile(filepath.Join(a.root, "notifications.json"))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	return json.Unmarshal(data, &a.notificationPreferences)
}

func (a *desktopApp) notificationEnabled(definition notificationDefinition) bool {
	if enabled, exists := a.notificationPreferences[definition.id]; exists {
		return enabled
	}
	return definition.defaultEnabled
}

func (a *desktopApp) setNotificationEnabled(id string, enabled bool) error {
	if !slices.ContainsFunc(notificationCatalog, func(definition notificationDefinition) bool { return definition.id == id }) {
		return errors.New("Unknown notification")
	}
	next := maps.Clone(a.notificationPreferences)
	if next == nil {
		next = make(map[string]bool)
	}
	next[id] = enabled
	data, err := json.MarshalIndent(next, "", "  ")
	if err != nil {
		return err
	}
	file, err := os.CreateTemp(a.root, ".notifications-*.json")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	_, writeErr := file.Write(append(data, '\n'))
	if err := errors.Join(writeErr, file.Close()); err != nil {
		return err
	}
	if err := os.Rename(file.Name(), filepath.Join(a.root, "notifications.json")); err != nil {
		return err
	}
	a.notificationPreferences = next
	return nil
}
