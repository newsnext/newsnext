package server

import (
	"bytes"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestStorageSeparatesConfigurationAndWorkspace(t *testing.T) {
	if err := initializeContracts(); err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	w, err := openWorkspace(root, false, nil)
	if err != nil {
		t.Fatal(err)
	}
	config, err := readJSON(w.configPath())
	if err != nil || len(config) != 5 || number(config["version"]) != storageVersion || config["settings"] == nil || config["web"] == nil || config["browser"] == nil {
		t.Fatal("configuration has an unexpected shape", err)
	}
	data, err := readJSON(w.path)
	if err != nil || len(data) != 3 || number(data["version"]) != storageVersion || data["data"] == nil || data["revision"] != config["revision"] {
		t.Fatal("workspace has an unexpected shape or revision", err)
	}
	for _, path := range []string{w.configPath(), w.path} {
		before, err := os.Stat(path)
		if err != nil || before.Mode().Perm() != 0600 {
			t.Fatal("storage file is not private", err)
		}
		for _, readonly := range []bool{true, false} {
			if _, err := openWorkspace(root, readonly, nil); err != nil {
				t.Fatal(err)
			}
			after, err := os.Stat(path)
			if err != nil || !os.SameFile(before, after) {
				t.Fatal("opening unchanged storage rewrote a file", err)
			}
		}
	}
}

func TestStorageCommitsIndependentChanges(t *testing.T) {
	s := transferServer(t)
	w := s.workspace
	var names []string
	w.changed = func(event Event) { names = append(names, event.Name) }
	workspace, err := os.Stat(w.path)
	if err != nil {
		t.Fatal(err)
	}
	patch := Object{"appearance": Object{"fontSize": 20}}
	for i := 0; i < 2; i++ {
		result, err := s.patchSettings(patch)
		state, ok := result.(settingsState)
		if err != nil || !ok || state.Revision != 1 {
			t.Fatal("settings patch did not return only the committed settings", err)
		}
	}
	if state, err := w.updateConfig(func(config *persistedConfig, _ ApplicationData) error {
		config.Web.Port = 7555
		config.Browser = browserSelection{Browser: Object{"id": "browser"}, Revision: "browser-revision"}
		return nil
	}); err != nil || state.Revision != 1 {
		t.Fatal("private configuration changed the public revision", err)
	}
	if after, err := os.Stat(w.path); err != nil || !os.SameFile(workspace, after) {
		t.Fatal("configuration changes replaced the Workspace file", err)
	}
	checkReopen := func() {
		t.Helper()
		reopened, err := openWorkspace(filepath.Dir(w.path), false, nil)
		if err != nil || canonical(reopened.Read()) != canonical(w.Read()) || reopened.webConfig() != w.webConfig() || canonical(reopened.browserSelection()) != canonical(w.browserSelection()) {
			t.Fatal("independently committed state did not survive reopening", err)
		}
	}
	checkReopen()
	config, err := os.Stat(w.configPath())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.Mutate(func(state *State) (any, error) {
		boardID := state.Data.BoardOrder[0]
		board := state.Data.Boards[boardID]
		board.Name = "New name"
		state.Data.Boards[boardID] = board
		return nil, nil
	}); err != nil {
		t.Fatal(err)
	}
	if after, err := os.Stat(w.configPath()); err != nil || !os.SameFile(config, after) {
		t.Fatal("Board rename replaced the configuration file", err)
	}
	if !slices.Equal(names, []string{"settings.changed", "state"}) || w.Read().Revision != 2 {
		t.Fatalf("unexpected events or revision: %v, %d", names, w.Read().Revision)
	}
	if _, err := os.Stat(w.journalPath()); !os.IsNotExist(err) {
		t.Fatal("independent changes left a journal", err)
	}
	checkReopen()
}

func TestStorageRejectsUnknownCurrentConfigurationFields(t *testing.T) {
	if err := initializeContracts(); err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	w, err := openWorkspace(root, false, nil)
	if err != nil {
		t.Fatal(err)
	}
	config, err := readJSON(w.configPath())
	if err != nil {
		t.Fatal(err)
	}
	object(config["web"])["unexpected"] = true
	if err := writePrivate(w.configPath(), config); err != nil {
		t.Fatal(err)
	}
	before, err := os.ReadFile(w.configPath())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := openWorkspace(root, false, nil); err == nil {
		t.Fatal("current configuration accepted an unknown field")
	}
	after, err := os.ReadFile(w.configPath())
	if err != nil || string(before) != string(after) {
		t.Fatal("rejected configuration was rewritten", err)
	}
}

func TestStorageRecoversCommittedConfigurationAndWorkspaceTogether(t *testing.T) {
	if err := initializeContracts(); err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	w, err := openWorkspace(root, false, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(w.configPath()); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(w.configPath(), 0700); err != nil {
		t.Fatal(err)
	}
	_, err = w.Mutate(func(state *State) (any, error) {
		object(state.Settings["appearance"])["appIconColor"] = "purple"
		boardID := state.Data.BoardOrder[0]
		board := state.Data.Boards[boardID]
		board.Name = "Committed together"
		state.Data.Boards[boardID] = board
		return nil, nil
	})
	if err != nil || !w.pending {
		t.Fatal("journal did not retain committed transaction", err)
	}
	if err := os.Remove(w.configPath()); err != nil {
		t.Fatal(err)
	}
	recovered, err := openWorkspace(root, false, nil)
	if err != nil {
		t.Fatal(err)
	}
	state := recovered.Read()
	if state.Revision != 1 || state.Data.Boards[state.Data.BoardOrder[0]].Name != "Committed together" || object(state.Settings["appearance"])["appIconColor"] != "purple" {
		t.Fatal("recovery mixed committed revisions")
	}
	if _, err := os.Stat(recovered.journalPath()); !os.IsNotExist(err) {
		t.Fatal("recovered journal was retained")
	}
	if err := os.Mkdir(recovered.journalPath(), 0700); err != nil {
		t.Fatal(err)
	}
	_, err = recovered.Mutate(func(state *State) (any, error) {
		boardID := state.Data.BoardOrder[0]
		board := state.Data.Boards[boardID]
		board.Name = "Failed transaction"
		state.Data.Boards[boardID] = board
		object(state.Settings["appearance"])["appIconColor"] = "blue"
		return nil, nil
	})
	if err == nil || recovered.Read().Revision != 1 {
		t.Fatal("failed commit changed authoritative state")
	}
}

func TestStorageRejectsIncompleteOrUnsupportedFiles(t *testing.T) {
	if err := initializeContracts(); err != nil {
		t.Fatal(err)
	}
	for _, scenario := range []string{"missing-config", "missing-workspace", "future-config", "unversioned-pair", "obsolete-widget-data", "obsolete-widget-field", "credentials-in-workspace"} {
		t.Run(scenario, func(t *testing.T) {
			root := t.TempDir()
			w, err := openWorkspace(root, false, nil)
			if err != nil {
				t.Fatal(err)
			}
			switch scenario {
			case "missing-config":
				err = os.Remove(w.configPath())
			case "missing-workspace":
				err = os.Remove(w.path)
			case "future-config":
				config := w.state.configFile()
				config.Version++
				err = writePrivate(w.configPath(), config)
			case "unversioned-pair":
				config, data := jsonValue(w.state.configFile()), jsonValue(w.state.workspaceRecord())
				delete(config, "version")
				delete(data, "version")
				if err = writePrivate(w.configPath(), config); err == nil {
					err = writePrivate(w.path, data)
				}
			case "obsolete-widget-data":
				data := w.state.workspaceRecord()
				data.Data.Version = 14
				err = writePrivate(w.path, data)
			case "obsolete-widget-field":
				data := jsonValue(w.state.workspaceRecord())
				object(data["data"])["liveWidgets"] = Object{"placement": Object{"insightId": "example"}}
				err = writePrivate(w.path, data)
			case "credentials-in-workspace":
				var data Object
				data, err = readJSON(w.path)
				if err == nil {
					data["secrets"] = Object{}
					err = writePrivate(w.path, data)
				}
			}
			if err != nil {
				t.Fatal(err)
			}
			before := map[string][]byte{}
			for _, path := range []string{w.configPath(), w.path} {
				data, err := os.ReadFile(path)
				if err != nil && !os.IsNotExist(err) {
					t.Fatal(err)
				}
				before[path] = data
			}
			if _, err := openWorkspace(root, false, nil); err == nil {
				t.Fatal("incomplete or unsupported storage was accepted")
			}
			for path, data := range before {
				after, err := os.ReadFile(path)
				if data == nil {
					if !os.IsNotExist(err) {
						t.Fatal("rejected storage recreated a missing file", err)
					}
				} else if err != nil || !bytes.Equal(data, after) {
					t.Fatal("rejected storage was changed", err)
				}
			}
			if _, err := os.Stat(w.journalPath()); !os.IsNotExist(err) {
				t.Fatal("rejected storage created a transaction")
			}
		})
	}
}
