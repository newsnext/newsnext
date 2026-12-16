package server

import (
	"database/sql"
	"os"
	"path/filepath"
	"reflect"
)

const workspaceSchemaVersion = 1

const workspaceSchema = `
CREATE TABLE workspace_metadata (
 id INTEGER PRIMARY KEY CHECK(id=1),
 version INTEGER NOT NULL,
 application_version INTEGER NOT NULL,
 revision INTEGER NOT NULL,
 board_order TEXT NOT NULL,
 pending_config TEXT
);
CREATE TABLE boards (id TEXT PRIMARY KEY, value_json TEXT NOT NULL);
CREATE TABLE live_cards (id TEXT PRIMARY KEY, value_json TEXT NOT NULL);
CREATE TABLE live_widgets (id TEXT PRIMARY KEY, value_json TEXT NOT NULL);
CREATE TABLE widget_storage (live_widget_id TEXT PRIMARY KEY, revision TEXT NOT NULL, value_json TEXT NOT NULL);
`

// Publish only a complete database. The pending config makes the database commit
// recoverable even if the process exits before config.json is checkpointed.
func (w *Workspace) createStorage() (err error) {
	if err = os.MkdirAll(filepath.Dir(w.path), 0700); err != nil {
		return err
	}
	file, err := os.CreateTemp(filepath.Dir(w.path), ".newsnext-workspace-")
	if err != nil {
		return err
	}
	temporary := file.Name()
	defer os.Remove(temporary)
	if err = file.Close(); err != nil {
		return err
	}
	w.db, err = sqliteOpen(temporary, false, 1)
	if err != nil {
		return err
	}
	if _, err = w.db.Exec(workspaceSchema); err == nil {
		err = w.persistData(ApplicationData{}, w.state, true, nil)
	}
	closeErr := w.db.Close()
	w.db = nil
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if err = os.Rename(temporary, w.path); err != nil {
		return err
	}
	w.db, err = sqliteOpen(w.path, false, 1)
	if err != nil {
		return err
	}
	w.pending = true
	return w.configureStorage()
}

func (w *Workspace) configureStorage() error {
	if w.readonly {
		return nil
	}
	_, err := w.db.Exec("PRAGMA journal_mode=WAL")
	return err
}

func (w *Workspace) loadStorage() (err error) {
	// Validate existing files with a read-only connection before enabling writes.
	w.db, err = sqliteOpen(w.path, true, 1)
	if err != nil {
		return err
	}
	tx, err := w.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var version int
	var revision uint64
	var order string
	var pending sql.NullString
	data := ApplicationData{}
	if err = tx.QueryRow("SELECT version,application_version,revision,board_order,pending_config FROM workspace_metadata WHERE id=1").Scan(&version, &data.Version, &revision, &order, &pending); err != nil {
		return err
	}
	if version != workspaceSchemaVersion {
		return fail("WORKSPACE_INVALID_DATA", "Unsupported Workspace database version")
	}
	if err = decodeStrict([]byte(order), &data.BoardOrder); err != nil {
		return err
	}
	if data.Boards, err = readWorkspaceRecords[Board](tx, "boards"); err != nil {
		return err
	}
	if data.LiveCards, err = readWorkspaceRecords[Card](tx, "live_cards"); err != nil {
		return err
	}
	if data.LiveWidgets, err = readWorkspaceRecords[Widget](tx, "live_widgets"); err != nil {
		return err
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	var config persistedConfig
	if pending.Valid {
		err = decodeStrict([]byte(pending.String), &config)
		w.pending = true
	} else {
		err = readStrict(w.configPath(), &config)
	}
	if err != nil {
		return err
	}
	if config.Version != storageVersion || config.Revision > maxStateRevision || (pending.Valid && config.Revision != revision) {
		return fail("WORKSPACE_INVALID_DATA", "Invalid Workspace configuration version or revision")
	}
	w.state = workspaceFile{State: State{Revision: max(revision, config.Revision), Data: data, Settings: config.Settings}, Proxy: config.Proxy, Web: config.Web, Browser: config.Browser, Retention: config.Retention}
	return nil
}

// Call after validating the loaded state, so rejected data is never rewritten.
func (w *Workspace) enableStorageWrites() error {
	if w.db == nil || w.readonly {
		return nil
	}
	if err := w.db.Close(); err != nil {
		return err
	}
	var err error
	w.db, err = sqliteOpen(w.path, false, 1)
	if err != nil {
		return err
	}
	return w.configureStorage()
}

func readWorkspaceRecords[T any](tx *sql.Tx, table string) (map[string]T, error) {
	rows, err := tx.Query("SELECT id,value_json FROM " + table)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	records := map[string]T{}
	for rows.Next() {
		var id, raw string
		var value T
		if err := rows.Scan(&id, &raw); err != nil {
			return nil, err
		}
		if err := decodeStrict([]byte(raw), &value); err != nil {
			return nil, err
		}
		records[id] = value
	}
	return records, rows.Err()
}

func writeWorkspaceRecords[T any](tx *sql.Tx, table string, previous, next map[string]T) error {
	for id := range previous {
		if _, exists := next[id]; !exists {
			if _, err := tx.Exec("DELETE FROM "+table+" WHERE id=?", id); err != nil {
				return err
			}
		}
	}
	for id, record := range next {
		if old, exists := previous[id]; exists && reflect.DeepEqual(old, record) {
			continue
		}
		encoded, err := marshal(record)
		if err != nil {
			return err
		}
		if _, err := tx.Exec("INSERT INTO "+table+"(id,value_json) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET value_json=excluded.value_json", id, string(encoded)); err != nil {
			return err
		}
	}
	return nil
}

func (w *Workspace) persistData(previous ApplicationData, next workspaceFile, includeConfig bool, backup widgetStorageBackup) error {
	tx, err := w.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := writeWorkspaceRecords(tx, "boards", previous.Boards, next.Data.Boards); err != nil {
		return err
	}
	if err := writeWorkspaceRecords(tx, "live_cards", previous.LiveCards, next.Data.LiveCards); err != nil {
		return err
	}
	if err := writeWorkspaceRecords(tx, "live_widgets", previous.LiveWidgets, next.Data.LiveWidgets); err != nil {
		return err
	}
	for instance, old := range previous.LiveWidgets {
		if next.Data.LiveWidgets[instance].WidgetID != old.WidgetID {
			if _, err := tx.Exec("DELETE FROM widget_storage WHERE live_widget_id=?", instance); err != nil {
				return err
			}
		}
	}
	if err := restoreWidgetStorage(tx, next.Data.LiveWidgets, backup); err != nil {
		return err
	}
	order, err := marshal(next.Data.BoardOrder)
	if err != nil {
		return err
	}
	var config any
	if includeConfig {
		encoded, err := marshal(next.configFile())
		if err != nil {
			return err
		}
		config = string(encoded)
	}
	_, err = tx.Exec(`INSERT INTO workspace_metadata(id,version,application_version,revision,board_order,pending_config) VALUES(1,?,?,?,?,?)
 ON CONFLICT(id) DO UPDATE SET version=excluded.version,application_version=excluded.application_version,revision=excluded.revision,board_order=excluded.board_order,pending_config=excluded.pending_config`, workspaceSchemaVersion, next.Data.Version, next.Revision, string(order), config)
	if err != nil {
		return err
	}
	return tx.Commit()
}
