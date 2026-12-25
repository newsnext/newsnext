package server

import (
	"context"
	"database/sql"
	"strings"

	"github.com/MoeForge/moego/json"
)

func validateWidgetStorage(values Object) error {
	if values == nil || len(values) > 1024 || len(raw(values)) > 1<<20 {
		return invalid("Widget storage must be an object with at most 1024 keys and 1 MiB")
	}
	for key := range values {
		if !validStorageKey(key) {
			return invalid("Invalid Widget storage key")
		}
	}
	return nil
}
func validStorageKey(key string) bool {
	return strings.TrimSpace(key) != "" && len(key) <= 256 && key != "constructor" && key != "__proto__" && key != "prototype"
}

func (w *Workspace) widgetValues(instance, definition string) (Widget, Object, string, error) {
	w.mu.RLock()
	defer w.mu.RUnlock()
	widget, ok := w.state.Data.LiveWidgets[instance]
	if !ok || widget.WidgetID != definition {
		return Widget{}, nil, "", fail("FORBIDDEN", "Widget instance is unavailable")
	}
	values := Object{}
	var revision, body string
	err := w.db.QueryRow("SELECT revision,value_json FROM widget_storage WHERE live_widget_id=?", instance).Scan(&revision, &body)
	if err == nil {
		err = json.Unmarshal([]byte(body), &values)
	}
	if err != nil && err != sql.ErrNoRows {
		return Widget{}, nil, "", err
	}
	return clone(widget), values, revision, nil
}

// A shared run may still be valid for other placements after this one switches.
func (w *Workspace) checkWidgetBrowser(instance, definition, connectionID string) error {
	w.mu.RLock()
	defer w.mu.RUnlock()
	current, exists := w.state.Data.LiveWidgets[instance]
	if !exists || current.WidgetID != definition || current.BrowserConnectionID != connectionID {
		return fail("WIDGET_CONFLICT", "Widget instance changed")
	}
	return nil
}

// A revision covers the entire instance so an action may atomically update multiple keys.
func (w *Workspace) saveWidgetValues(ctx context.Context, instance string, widget Widget, revision string, values Object, keys []string) error {
	if err := validateWidgetStorage(values); err != nil {
		return err
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.readonly {
		return fail("READ_ONLY", "Workspace is read-only")
	}
	current, exists := w.state.Data.LiveWidgets[instance]
	if !exists || current.WidgetID != widget.WidgetID || current.BrowserConnectionID != widget.BrowserConnectionID || current.CreatedAt != widget.CreatedAt || canonical(current.Patch["params"]) != canonical(widget.Patch["params"]) {
		return fail("WIDGET_CONFLICT", "Widget instance changed")
	}
	var result sql.Result
	var err error
	if revision == "" {
		result, err = w.db.ExecContext(ctx, "INSERT INTO widget_storage VALUES (?,?,?) ON CONFLICT DO NOTHING", instance, id(), string(raw(values)))
	} else {
		result, err = w.db.ExecContext(ctx, "UPDATE widget_storage SET revision=?,value_json=? WHERE live_widget_id=? AND revision=?", id(), string(raw(values)), instance, revision)
	}
	if err != nil {
		return err
	}
	if n, err := result.RowsAffected(); err != nil {
		return err
	} else if n != 1 {
		return fail("WIDGET_CONFLICT", "Widget storage changed. Read the latest values before retrying.")
	}
	if w.changed != nil {
		w.changed(Event{Name: "widget.storageChanged", Payload: Object{"liveWidgetId": instance, "keys": keys}})
	}
	return nil
}
