package server

import (
	"bytes"
	"os"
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
	if err != nil || len(config) != 4 || config["settings"] == nil || config["web"] == nil || config["browser"] == nil {
		t.Fatal("configuration has an unexpected shape", err)
	}
	data, err := readJSON(w.path)
	if err != nil || len(data) != 2 || data["data"] == nil || data["revision"] != config["revision"] {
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
	config["iconColor"] = "blue"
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
	_, err = w.Mutate(func(state *workspaceFile) (any, error) {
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
	_, err = recovered.Mutate(func(state *workspaceFile) (any, error) {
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
	for _, scenario := range []string{"missing-config", "missing-workspace", "mismatched-revisions", "credentials-in-workspace"} {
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
			case "mismatched-revisions":
				var config persistedConfig
				if err = readStrict(w.configPath(), &config); err == nil {
					config.Revision++
					err = writePrivate(w.configPath(), config)
				}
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
