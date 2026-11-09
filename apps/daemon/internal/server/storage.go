package server

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
)

type webConfig struct {
	Enabled         bool   `json:"enabled"`
	Host            string `json:"host"`
	Port            int    `json:"port"`
	RequirePassword bool   `json:"requirePassword"`
	PasswordHash    string `json:"passwordHash,omitempty"`
}
type persistedConfig struct {
	Revision uint64           `json:"revision"`
	Settings Object           `json:"settings"`
	Web      webConfig        `json:"web"`
	Browser  browserSelection `json:"browser"`
}
type persistedWorkspace struct {
	Revision uint64          `json:"revision"`
	Data     ApplicationData `json:"data"`
}

func readStrict(path string, value any) error {
	b, err := os.ReadFile(path)
	if err != nil {
		return err
	}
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

func (w *Workspace) load() (created bool, err error) {
	if err := readStrict(w.journalPath(), &w.state); err == nil {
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
		boardID := id()
		board := Board{Color: "red", CreatedAt: now(), Layer: "now", Name: "My Board"}
		board.Now.LiveCards, board.Next.LiveWidgets = []string{}, []string{}
		w.state = workspaceFile{
			State:   State{Data: ApplicationData{Version: 14, BoardOrder: []string{boardID}, Boards: map[string]Board{boardID: board}, LiveCards: map[string]Card{}, LiveWidgets: map[string]Widget{}}, Settings: clone(contracts.Defaults)},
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
	if data.Revision != config.Revision {
		return false, fail("WORKSPACE_INVALID_DATA", "Workspace and configuration revisions differ")
	}
	w.state = workspaceFile{State: State{Revision: data.Revision, Data: data.Data, Settings: config.Settings}, Web: config.Web, Browser: config.Browser}
	return false, nil
}

func validateWebConfig(config webConfig) error {
	if config.Port < 0 || config.Port > 65535 || !validBindHost(config.Host) || config.RequirePassword && config.PasswordHash == "" {
		return fail("WORKSPACE_INVALID_DATA", "Invalid Web configuration")
	}
	return nil
}

// The synced journal is the commit point. A failed checkpoint is retried before
// accepting another mutation; readers can always recover the committed snapshot.
func (w *Workspace) persist(next workspaceFile) error {
	if w.pending {
		if err := w.checkpoint(w.state); err != nil {
			return err
		}
	}
	if err := writePrivate(w.journalPath(), next); err != nil {
		return err
	}
	w.pending = true
	_ = w.checkpoint(next)
	return nil
}
func (w *Workspace) checkpoint(state workspaceFile) error {
	if err := writePrivate(w.path, persistedWorkspace{Revision: state.Revision, Data: state.Data}); err != nil {
		return err
	}
	if err := writePrivate(w.configPath(), persistedConfig{Revision: state.Revision, Settings: state.Settings, Web: state.Web, Browser: state.Browser}); err != nil {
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
