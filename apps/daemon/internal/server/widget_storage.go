package server

import (
	"context"
	"database/sql"
	"strings"

	"github.com/MoeForge/moego/json"
)

type widgetStorageBackup map[string]Object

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

// Caller holds the workspace read lock across both export slices.
func (w *Workspace) exportBoardsLocked() (Object, error) {
	data := jsonValue(w.state.Data)
	rows, err := w.db.Query("SELECT live_widget_id,value_json FROM widget_storage")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	saved := Object{}
	for rows.Next() {
		var instance, body string
		if err := rows.Scan(&instance, &body); err != nil {
			return nil, err
		}
		var values Object
		if err := json.Unmarshal([]byte(body), &values); err != nil {
			return nil, err
		}
		if len(values) > 0 {
			saved[instance] = values
		}
	}
	if len(saved) > 0 {
		data["widgetStorage"] = saved
	}
	return data, rows.Err()
}

func restoreWidgetStorage(tx *sql.Tx, instances map[string]Widget, backup widgetStorageBackup) error {
	if backup == nil {
		return nil
	}
	if _, err := tx.Exec("DELETE FROM widget_storage"); err != nil {
		return err
	}
	for instance, values := range backup {
		if _, ok := instances[instance]; !ok {
			return invalid("Unknown Widget storage owner")
		}
		if err := validateWidgetStorage(values); err != nil {
			return err
		}
		if _, err := tx.Exec("INSERT INTO widget_storage VALUES (?,?,?)", instance, id(), string(raw(values))); err != nil {
			return err
		}
	}
	return nil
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
	if !exists || current.WidgetID != widget.WidgetID || current.CreatedAt != widget.CreatedAt || canonical(current.Patch["params"]) != canonical(widget.Patch["params"]) {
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
