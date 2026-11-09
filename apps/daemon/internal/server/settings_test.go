package server

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestIncompleteIconSettingsAreRejectedWithoutChangingData(t *testing.T) {
	s := transferServer(t)
	root := filepath.Dir(s.workspace.path)
	state := clone(s.workspace.state)
	delete(object(state.Settings["appearance"]), "appIconColor")
	if err := writePrivate(s.workspace.configPath(), persistedConfig{Revision: state.Revision, Settings: state.Settings, Web: state.Web, Browser: state.Browser}); err != nil {
		t.Fatal(err)
	}
	saved, _ := os.ReadFile(s.workspace.configPath())
	if _, err := openWorkspace(root, false, nil); err == nil {
		t.Fatal("incomplete settings were accepted at startup")
	}
	after, _ := os.ReadFile(s.workspace.configPath())
	if string(saved) != string(after) {
		t.Fatal("rejected workspace was rewritten")
	}
	before := s.workspace.Read()
	input := transferInput("settings")
	input["file"] = Object{"kind": portableDataKind, "version": portableDataVersion, "data": Object{"settings": state.Settings}}
	if _, err := s.importData(input); err == nil {
		t.Fatal("incomplete settings were accepted on import")
	}
	if !reflect.DeepEqual(before, s.workspace.Read()) {
		t.Fatal("rejected import changed settings")
	}
}

func TestSharedAppIconPersistsAndRejectsInvalidChanges(t *testing.T) {
	s := transferServer(t)
	var published State
	s.workspace.changed = func(state State) { published = state }
	if _, err := s.patchSettings(Object{"appearance": Object{"appIconColor": "purple"}}); err != nil {
		t.Fatal(err)
	}
	if text(object(published.Settings["appearance"])["appIconColor"]) != "purple" {
		t.Fatal("shared state did not publish the App icon change")
	}
	reopened, err := openWorkspace(filepath.Dir(s.workspace.path), false, nil)
	if err != nil || !reflect.DeepEqual(reopened.Read(), s.workspace.Read()) {
		t.Fatal("shared App icon did not survive reopening", err)
	}
	before := s.workspace.Read()
	disk, _ := os.ReadFile(s.workspace.path)
	for _, color := range []any{nil, "invalid", "../../icon", "#ad46ff", 3, Object{}} {
		if _, err := s.patchSettings(Object{"appearance": Object{"appIconColor": color}}); err == nil {
			t.Fatalf("invalid App icon accepted: %v", color)
		}
	}
	after, _ := os.ReadFile(s.workspace.path)
	if string(disk) != string(after) || !reflect.DeepEqual(before, s.workspace.Read()) {
		t.Fatal("invalid icon change modified shared state")
	}
	s.workspace.readonly = true
	if _, err := s.patchSettings(Object{"appearance": Object{"appIconColor": "blue"}}); err == nil {
		t.Fatal("read-only App icon change succeeded")
	}
}
