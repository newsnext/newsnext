package server

import (
	"bytes"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func storageWorkspace(t *testing.T, root string, readonly bool) *Workspace {
	t.Helper()
	if err := initializeContracts(); err != nil {
		t.Fatal(err)
	}
	w, err := openWorkspace(root, readonly, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { w.Close() })
	return w
}

func TestStorageSeparatesConfigurationAndWorkspace(t *testing.T) {
	root := t.TempDir()
	w := storageWorkspace(t, root, false)
	config, err := readJSON(w.configPath())
	if err != nil || len(config) != 5 || number(config["version"]) != storageVersion || config["settings"] == nil || config["web"] == nil || config["browser"] == nil {
		t.Fatal("unexpected configuration", err)
	}
	var boards int
	if err := w.db.QueryRow("SELECT count(*) FROM boards").Scan(&boards); err != nil || boards != 1 {
		t.Fatal("missing Board records", err)
	}
	for _, path := range []string{w.configPath(), w.path} {
		before, err := os.Stat(path)
		if err != nil || before.Mode().Perm() != 0600 {
			t.Fatal("storage is not private", err)
		}
		for _, readonly := range []bool{true, false} {
			reopened := storageWorkspace(t, root, readonly)
			if canonical(reopened.Read()) != canonical(w.Read()) {
				t.Fatal("reopened state differs")
			}
			after, err := os.Stat(path)
			if err != nil || !os.SameFile(before, after) {
				t.Fatal("opening storage replaced a file", err)
			}
		}
	}
	if _, err := os.Stat(filepath.Join(root, "workspace.json")); !os.IsNotExist(err) {
		t.Fatal("new storage created legacy JSON", err)
	}
}

func TestStorageCommitsIndependentChanges(t *testing.T) {
	s := workspaceTestServer(t)
	w := s.workspace
	var names []string
	w.changed = func(event Event) { names = append(names, event.Name) }
	var before uint64
	if err := w.db.QueryRow("SELECT revision FROM workspace_metadata").Scan(&before); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		result, err := s.patchSettings(Object{"appearance": Object{"fontSize": 20}})
		state, ok := result.(settingsState)
		if err != nil || !ok || state.Revision != 1 {
			t.Fatal("settings patch revision", err)
		}
	}
	if state, err := w.updateConfig(func(config *persistedConfig, _ ApplicationData) error {
		config.Web.Port = 7555
		config.Browser = browserSelection{DefaultID: "browser", Connections: []browserConnection{{ID: "browser", InstallationID: "install", Browser: "chrome", Name: "Personal"}}, Revision: "browser-revision"}
		return nil
	}); err != nil || state.Revision != 1 {
		t.Fatal("private configuration changed revision", err)
	}
	var after uint64
	if err := w.db.QueryRow("SELECT revision FROM workspace_metadata").Scan(&after); err != nil || before != after {
		t.Fatal("configuration wrote Workspace", err)
	}
	checkReopen := func() {
		t.Helper()
		reopened := storageWorkspace(t, w.root, true)
		if canonical(reopened.Read()) != canonical(w.Read()) || reopened.webConfig() != w.webConfig() || canonical(reopened.browserSelection()) != canonical(w.browserSelection()) {
			t.Fatal("committed state did not survive reopening")
		}
	}
	checkReopen()
	config, err := os.Stat(w.configPath())
	if err != nil {
		t.Fatal(err)
	}
	if _, err = w.Mutate(t.Context(), func(state *State) (any, error) {
		boardID := state.Data.BoardOrder[0]
		board := state.Data.Boards[boardID]
		board.Name = "New name"
		state.Data.Boards[boardID] = board
		return nil, nil
	}); err != nil {
		t.Fatal(err)
	}
	if after, err := os.Stat(w.configPath()); err != nil || !os.SameFile(config, after) {
		t.Fatal("Board rename replaced configuration", err)
	}
	if !slices.Equal(names, []string{"settings.changed", "state"}) || w.Read().Revision != 2 {
		t.Fatal("unexpected events/revision", names)
	}
	checkReopen()
}

func TestStorageRecoversCommittedConfigurationAndWorkspaceTogether(t *testing.T) {
	root := t.TempDir()
	w := storageWorkspace(t, root, false)
	if err := os.Remove(w.configPath()); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(w.configPath(), 0700); err != nil {
		t.Fatal(err)
	}
	_, err := w.Mutate(t.Context(), func(state *State) (any, error) {
		object(state.Settings["appearance"])["appIconColor"] = "purple"
		boardID := state.Data.BoardOrder[0]
		board := state.Data.Boards[boardID]
		board.Name = "Committed together"
		state.Data.Boards[boardID] = board
		return nil, nil
	})
	if err != nil || !w.pending {
		t.Fatal("database did not retain committed configuration", err)
	}
	// A pending checkpoint must block subsequent writes if config.json still fails.
	before := canonical(w.Read())
	if _, err := w.Mutate(t.Context(), func(state *State) (any, error) { return nil, nil }); err == nil || canonical(w.Read()) != before {
		t.Fatal("failed checkpoint allowed another write")
	}
	if err := os.Remove(w.configPath()); err != nil {
		t.Fatal(err)
	}
	readonly := storageWorkspace(t, root, true)
	if canonical(readonly.Read()) != before {
		t.Fatal("read-only recovery lost committed state")
	}
	if _, err := os.Stat(w.configPath()); !os.IsNotExist(err) {
		t.Fatal("read-only recovery wrote configuration", err)
	}
	recovered := storageWorkspace(t, root, false)
	if canonical(recovered.Read()) != before || recovered.pending {
		t.Fatal("recovery mixed revisions")
	}
	// Abort after record writes to exercise SQLite rollback and in-memory isolation.
	if _, err := recovered.db.Exec(`CREATE TRIGGER fail_commit BEFORE UPDATE ON workspace_metadata BEGIN SELECT RAISE(ABORT,'test write failure'); END`); err != nil {
		t.Fatal(err)
	}
	_, err = recovered.Mutate(t.Context(), func(state *State) (any, error) {
		boardID := state.Data.BoardOrder[0]
		board := state.Data.Boards[boardID]
		board.Name = "Failed transaction"
		state.Data.Boards[boardID] = board
		object(state.Settings["appearance"])["appIconColor"] = "blue"
		return nil, nil
	})
	if err == nil || canonical(recovered.Read()) != before {
		t.Fatal("failed commit changed authoritative state")
	}
	reopened := storageWorkspace(t, root, true)
	if canonical(reopened.Read()) != before {
		t.Fatal("failed commit changed persisted records")
	}
}

func TestStorageOnlyWritesChangedRecords(t *testing.T) {
	w := workspaceTestServer(t).workspace
	if _, err := w.Mutate(t.Context(), func(state *State) (any, error) {
		return mutateData(&state.Data, "board.create", Object{"name": "Second"}, nil)
	}); err != nil {
		t.Fatal(err)
	}
	first := w.Read().Data.BoardOrder[0]
	if _, err := w.db.Exec(`CREATE TABLE touched(id TEXT); CREATE TRIGGER record_update AFTER UPDATE ON boards BEGIN INSERT INTO touched VALUES(new.id); END; CREATE TRIGGER record_delete AFTER DELETE ON boards BEGIN INSERT INTO touched VALUES(old.id); END; CREATE TRIGGER record_insert AFTER INSERT ON boards BEGIN INSERT INTO touched VALUES(new.id); END;`); err != nil {
		t.Fatal(err)
	}
	if _, err := w.Mutate(t.Context(), func(state *State) (any, error) {
		board := state.Data.Boards[first]
		board.Name = "Changed"
		state.Data.Boards[first] = board
		return nil, nil
	}); err != nil {
		t.Fatal(err)
	}
	var count int
	var id string
	if err := w.db.QueryRow("SELECT count(*),min(id) FROM touched").Scan(&count, &id); err != nil || count != 1 || id != first {
		t.Fatal("unchanged Board was rewritten", count, id, err)
	}
}

func TestStorageRecordsSurviveReopeningAndDeletion(t *testing.T) {
	w := workspaceTestServer(t).workspace
	if _, err := w.Mutate(t.Context(), func(state *State) (any, error) {
		if _, err := mutateData(&state.Data, "board.create", Object{"name": "Saved Board"}, nil); err != nil {
			return nil, err
		}
		slices.Reverse(state.Data.BoardOrder)
		boardID := state.Data.BoardOrder[0]
		board := state.Data.Boards[boardID]
		board.Now.LiveCards = []string{"saved-card"}
		state.Data.Boards[boardID] = board
		state.Data.LiveCards["saved-card"] = Card{CreatedAt: now(), FeedID: "rss:feed", HistoryScopeID: "saved-history", Source: Object{"title": "RSS", "color": "orange"}, Patch: Object{"params": Object{"url": "https://example.com/feed"}}, Metadata: Object{"description": "Saved metadata"}}
		return mutateData(&state.Data, "liveWidget.create", Object{"boardId": boardID, "widgetId": "example", "size": Object{"width": 2, "height": 1}}, nil)
	}); err != nil {
		t.Fatal(err)
	}
	reopened := storageWorkspace(t, w.root, true)
	if canonical(reopened.Read()) != canonical(w.Read()) {
		t.Fatal("persisted records or order changed")
	}
	if _, err := w.Mutate(t.Context(), func(state *State) (any, error) {
		return mutateData(&state.Data, "board.delete", Object{"boardId": state.Data.BoardOrder[0], "deleteLiveCards": true}, nil)
	}); err != nil {
		t.Fatal(err)
	}
	deleted := storageWorkspace(t, w.root, true)
	data := deleted.Read().Data
	if canonical(deleted.Read()) != canonical(w.Read()) || len(data.LiveCards) != 0 || len(data.LiveWidgets) != 0 {
		t.Fatal("deleted records survived reopening")
	}
}

func TestStorageRejectsInvalidFilesWithoutChangingThem(t *testing.T) {
	for _, scenario := range []string{"missing-config", "missing-workspace", "future-config", "unknown-config", "future-workspace", "obsolete-data", "obsolete-widget", "invalid-record", "corrupt-database"} {
		t.Run(scenario, func(t *testing.T) {
			root := t.TempDir()
			w := storageWorkspace(t, root, false)
			switch scenario {
			case "missing-config":
				if err := os.Remove(w.configPath()); err != nil {
					t.Fatal(err)
				}
			case "missing-workspace":
				w.Close()
				if err := os.Remove(w.path); err != nil {
					t.Fatal(err)
				}
			case "future-config", "unknown-config":
				config, err := readJSON(w.configPath())
				if err != nil {
					t.Fatal(err)
				}
				if scenario == "future-config" {
					config["version"] = storageVersion + 1
				} else {
					object(config["web"])["unexpected"] = true
				}
				if err := writePrivate(w.configPath(), config); err != nil {
					t.Fatal(err)
				}
			case "future-workspace":
				if _, err := w.db.Exec("UPDATE workspace_metadata SET version=99"); err != nil {
					t.Fatal(err)
				}
			case "obsolete-data":
				if _, err := w.db.Exec("UPDATE workspace_metadata SET application_version=14"); err != nil {
					t.Fatal(err)
				}
			case "obsolete-widget":
				if _, err := w.db.Exec(`INSERT INTO live_widgets VALUES('placement','{"insightId":"example"}')`); err != nil {
					t.Fatal(err)
				}
			case "invalid-record":
				if _, err := w.db.Exec(`UPDATE boards SET value_json='{}'`); err != nil {
					t.Fatal(err)
				}
			case "corrupt-database":
				w.Close()
				if err := os.WriteFile(w.path, []byte("invalid"), 0600); err != nil {
					t.Fatal(err)
				}
			}
			w.Close()
			before := map[string][]byte{}
			for _, path := range []string{w.configPath(), w.path} {
				data, err := os.ReadFile(path)
				if err != nil && !os.IsNotExist(err) {
					t.Fatal(err)
				}
				before[path] = data
			}
			rejected, err := openWorkspace(root, false, nil)
			if err == nil {
				rejected.Close()
				t.Fatal("invalid storage accepted")
			}
			for path, data := range before {
				after, err := os.ReadFile(path)
				if data == nil {
					if !os.IsNotExist(err) {
						t.Fatal("recreated rejected storage", err)
					}
				} else if err != nil || !bytes.Equal(data, after) {
					t.Fatal("rejected storage changed", err)
				}
			}
		})
	}
}

func TestStorageRejectsObsoleteLayoutsWithoutInitializing(t *testing.T) {
	for _, name := range []string{"workspace.json", "data/.state-transaction.json"} {
		t.Run(name, func(t *testing.T) {
			root := t.TempDir()
			path := filepath.Join(root, name)
			original := []byte(`{"obsolete":true}`)
			if err := writePrivateBytes(path, original); err != nil {
				t.Fatal(err)
			}
			if w, err := openWorkspace(root, false, nil); err == nil {
				w.Close()
				t.Fatal("obsolete layout initialized replacement state")
			}
			after, err := os.ReadFile(path)
			if err != nil || !bytes.Equal(original, after) {
				t.Fatal("rejected layout changed", err)
			}
			for _, current := range []string{"config.json", "data/newsnext.workspace.db"} {
				if _, err := os.Stat(filepath.Join(root, current)); !os.IsNotExist(err) {
					t.Fatal("rejected layout created current state", err)
				}
			}
		})
	}
}

func TestStorageReadonlyDoesNotInitialize(t *testing.T) {
	root := t.TempDir()
	w := storageWorkspace(t, root, true)
	if w.db != nil {
		t.Fatal("read-only opening initialized SQLite")
	}
	entries, err := os.ReadDir(root)
	if err != nil || len(entries) != 0 {
		t.Fatal("read-only opening created files", err)
	}
}
