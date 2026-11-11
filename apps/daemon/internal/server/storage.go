package server

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
)

const storageVersion = 1

type webConfig struct {
	Enabled bool   `json:"enabled"`
	Host    string `json:"host"`
	Port    int    `json:"port"`
}

type persistedConfig struct {
	Version  int              `json:"version"`
	Revision uint64           `json:"revision"`
	Settings Object           `json:"settings"`
	Web      webConfig        `json:"web"`
	Browser  browserSelection `json:"browser"`
}
type persistedWorkspace struct {
	Version  int             `json:"version"`
	Revision uint64          `json:"revision"`
	Data     ApplicationData `json:"data"`
}
type stateTransaction struct {
	Version int `json:"version"`
	workspaceFile
}

func (s workspaceFile) configFile() persistedConfig {
	return persistedConfig{Version: storageVersion, Revision: s.Revision, Settings: s.Settings, Web: s.Web, Browser: s.Browser}
}
func (s workspaceFile) workspaceRecord() persistedWorkspace {
	return persistedWorkspace{Version: storageVersion, Revision: s.Revision, Data: s.Data}
}

func readStrict(path string, value any) error {
	b, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	return decodeStrict(b, value)
}

func decodeStrict(b []byte, value any) error {
	decoder := json.NewDecoder(bytes.NewReader(b))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(value); err != nil {
		return err
	}
	if _, err := decoder.Token(); err != io.EOF {
		return fail("WORKSPACE_INVALID_DATA", "Unexpected trailing JSON data")
	}
	return nil
}
func (w *Workspace) configPath() string { return filepath.Join(filepath.Dir(w.path), "config.json") }
func (w *Workspace) journalPath() string {
	return filepath.Join(filepath.Dir(w.path), "data", ".state-transaction.json")
}

// New state needs a journaled commit; pending means an existing committed
// journal still needs checkpointing.
func (w *Workspace) load() (created bool, err error) {
	var journal stateTransaction
	if err := readStrict(w.journalPath(), &journal); err == nil {
		if journal.Version != storageVersion {
			return false, fail("WORKSPACE_INVALID_DATA", "Unsupported state transaction version")
		}
		w.state = journal.workspaceFile
		w.pending = true
		return false, nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return false, err
	}
	var config persistedConfig
	var data persistedWorkspace
	configErr := readStrict(w.configPath(), &config)
	dataErr := readStrict(w.path, &data)
	if errors.Is(configErr, os.ErrNotExist) && errors.Is(dataErr, os.ErrNotExist) {
		w.state = workspaceFile{
			State:   State{Data: newApplicationData("My Board"), Settings: clone(contracts.Defaults)},
			Web:     webConfig{Enabled: true, Host: "127.0.0.1"},
			Browser: browserSelection{Revision: id()},
		}
		return true, nil
	}
	if configErr != nil {
		return false, configErr
	}
	if dataErr != nil {
		return false, dataErr
	}
	if data.Version != storageVersion || config.Version != storageVersion {
		return false, fail("WORKSPACE_INVALID_DATA", "Unsupported storage version")
	}
	w.state = workspaceFile{State: State{Revision: max(data.Revision, config.Revision), Data: data.Data, Settings: config.Settings}, Web: config.Web, Browser: config.Browser}
	return false, nil
}

func validateWebConfig(config webConfig) error {
	if config.Port < 0 || config.Port > 65535 || !validBindHost(config.Host) {
		return fail("WORKSPACE_INVALID_DATA", "Invalid Web configuration")
	}
	return nil
}

// The synced journal is the commit point. A failed checkpoint is retried before
// accepting another mutation; readers can always recover the committed snapshot.
func (w *Workspace) persistPair(next workspaceFile) error {
	if err := w.flushPending(); err != nil {
		return err
	}
	if err := writePrivate(w.journalPath(), stateTransaction{Version: storageVersion, workspaceFile: next}); err != nil {
		return err
	}
	w.pending = true
	_ = w.checkpoint(next)
	return nil
}
func (w *Workspace) flushPending() error {
	if w.pending {
		return w.checkpoint(w.state)
	}
	return nil
}
func (w *Workspace) checkpoint(state workspaceFile) error {
	if err := writePrivate(w.path, state.workspaceRecord()); err != nil {
		return err
	}
	if err := writePrivate(w.configPath(), state.configFile()); err != nil {
		return err
	}
	if err := os.Remove(w.journalPath()); err != nil {
		return err
	}
	w.pending = false
	return nil
}
func (w *Workspace) webConfig() webConfig { w.mu.RLock(); defer w.mu.RUnlock(); return w.state.Web }
func (w *Workspace) browserSelection() browserSelection {
	w.mu.RLock()
	defer w.mu.RUnlock()
	return clone(w.state.Browser)
}
