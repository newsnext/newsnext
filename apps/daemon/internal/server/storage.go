package server

import (
	"bytes"
	"errors"
	"io"
	"newsnext/server/protocol"
	"os"
	"path/filepath"

	"github.com/MoeForge/moego/json"
)

const storageVersion = 1

type webConfig struct {
	Enabled bool   `json:"enabled"`
	Host    string `json:"host"`
	Port    int    `json:"port"`
}

type persistedConfig struct {
	Proxy     protocol.ProxySettings `json:"proxy,omitzero"`
	Retention storageRetention       `json:"retention,omitzero"`
	Version   int                    `json:"version"`
	Revision  uint64                 `json:"revision"`
	Settings  Object                 `json:"settings"`
	Web       webConfig              `json:"web"`
	Browser   browserSelection       `json:"browser"`
}

func (s workspaceFile) configFile() persistedConfig {
	return persistedConfig{Proxy: s.Proxy, Retention: s.Retention, Version: storageVersion, Revision: s.Revision, Settings: s.Settings, Web: s.Web, Browser: s.Browser}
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
func (w *Workspace) configPath() string { return filepath.Join(w.root, "config.json") }

// Only the current layout is supported. Missing one half of existing state
// must never silently initialize a replacement Workspace.
func (w *Workspace) load() (created bool, err error) {
	if _, err := os.Stat(w.path); err == nil {
		return false, w.loadStorage()
	} else if !errors.Is(err, os.ErrNotExist) {
		return false, err
	}
	for _, path := range []string{w.configPath(), filepath.Join(w.root, "workspace.json"), filepath.Join(w.root, "data", ".state-transaction.json")} {
		if _, err := os.Stat(path); err == nil {
			return false, fail("WORKSPACE_INVALID_DATA", "Missing Workspace database or unsupported storage layout")
		} else if !errors.Is(err, os.ErrNotExist) {
			return false, err
		}
	}
	w.state = workspaceFile{
		State:   State{Data: newApplicationData("My Board"), Settings: clone(contracts.Defaults)},
		Web:     webConfig{Enabled: true, Host: "127.0.0.1"},
		Browser: browserSelection{Revision: id()},
	}
	return true, nil
}

func validateWebConfig(config webConfig) error {
	if config.Port < 0 || config.Port > 65535 || !validBindHost(config.Host) {
		return fail("WORKSPACE_INVALID_DATA", "Invalid Web configuration")
	}
	return nil
}

// SQLite commits the application records and pending configuration together.
// A failed JSON checkpoint is recovered before accepting another mutation.
func (w *Workspace) persistPair(next workspaceFile, backup widgetStorageBackup) error {
	if err := w.flushPending(); err != nil {
		return err
	}
	if err := w.persistData(w.state.Data, next, true, backup); err != nil {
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
	if err := writePrivate(w.configPath(), state.configFile()); err != nil {
		return err
	}
	if _, err := w.db.Exec("UPDATE workspace_metadata SET pending_config=NULL WHERE id=1"); err != nil {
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
