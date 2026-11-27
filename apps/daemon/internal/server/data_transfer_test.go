package server

import (
	"net/http/httptest"
	"os"
	"reflect"
	"strings"
	"testing"
)

func transferServer(t *testing.T) *Server {
	t.Helper()
	if err := initializeContracts(); err != nil {
		t.Fatal(err)
	}
	w, err := openWorkspace(t.TempDir(), false, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { w.Close() })
	return &Server{workspace: w}
}
func transferInput(slices ...string) Object {
	values := []any{}
	for _, id := range slices {
		values = append(values, id)
	}
	return Object{"slices": values}
}
func TestPortableDataRoundTripAndAtomicFailure(t *testing.T) {
	source := transferServer(t)
	if _, err := source.workspace.Mutate(t.Context(), func(state *State) (any, error) {
		boardID := state.Data.BoardOrder[0]
		board := state.Data.Boards[boardID]
		board.Now.LiveCards = []string{"card"}
		state.Data.Boards[boardID] = board
		state.Data.LiveCards["card"] = Card{
			CreatedAt: now(), FeedID: "rss:feed", HistoryScopeID: "card-history",
			Source:          Object{"title": "RSS", "color": "orange"},
			Patch:           Object{"params": Object{"url": "https://example.com/feed"}},
			InitialMetadata: Object{"title": []any{Object{"name": "Discovered profile"}}, "description": "Saved creation metadata"},
		}
		return nil, nil
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := source.patchSettings(Object{"appearance": Object{"fontSize": float64(20), "appIconColor": "purple", "timelineScrollAnchoring": false}}); err != nil {
		t.Fatal(err)
	}
	exported, err := source.exportData(transferInput("settings", "boards"))
	if err != nil {
		t.Fatal(err)
	}
	target := transferServer(t)
	input := transferInput("settings", "boards")
	input["file"] = exported
	if _, err = target.importData(t.Context(), input); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(source.workspace.Read().Data, target.workspace.Read().Data) || !reflect.DeepEqual(source.workspace.Read().Settings, target.workspace.Read().Settings) {
		t.Fatal("portable data did not round trip")
	}
	before := target.workspace.Read()
	diskBefore, _ := os.ReadFile(target.workspace.path)
	broken := clone(object(exported))
	object(object(object(broken["data"])["settings"])["appearance"])["fontSize"] = float64(100)
	input["file"] = broken
	if _, err = target.importData(t.Context(), input); err == nil {
		t.Fatal("invalid settings accepted")
	}
	diskAfter, _ := os.ReadFile(target.workspace.path)
	if !reflect.DeepEqual(before, target.workspace.Read()) || string(diskBefore) != string(diskAfter) {
		t.Fatal("failed import partially replaced data or settings")
	}
}
func TestPortableDataSelectionsAndReset(t *testing.T) {
	s := transferServer(t)
	before := s.workspace.Read()
	result, err := s.exportData(transferInput("settings"))
	if err != nil {
		t.Fatal(err)
	}
	data := object(object(result)["data"])
	if len(data) != 1 || data["settings"] == nil {
		t.Fatal("export included unselected boards")
	}
	for _, input := range []Object{transferInput(), transferInput("unknown"), transferInput("boards", "boards")} {
		if _, err = s.exportData(input); err == nil {
			t.Fatal("invalid selection accepted")
		}
	}
	input := transferInput("boards")
	input["file"] = result
	if _, err = s.importData(t.Context(), input); err == nil {
		t.Fatal("missing selected data accepted")
	}
	if !reflect.DeepEqual(before, s.workspace.Read()) {
		t.Fatal("failed import changed state")
	}
	if _, err = s.resetData(t.Context(), Object{"boardName": "New board"}); err != nil {
		t.Fatal(err)
	}
	state := s.workspace.Read()
	if state.Revision != before.Revision+1 || len(state.Data.BoardOrder) != 1 || state.Data.Boards[state.Data.BoardOrder[0]].Name != "New board" || !reflect.DeepEqual(state.Settings, contracts.Defaults) {
		t.Fatal("reset was not one complete state mutation")
	}
	s.workspace.readonly = true
	if _, err = s.resetData(t.Context(), Object{"boardName": "Denied"}); err == nil {
		t.Fatal("read-only reset accepted")
	}
}

func TestDataImportKeepsBoundedHTTPBody(t *testing.T) {
	w := &webServer{}
	body := `{"padding":"` + strings.Repeat("x", 3<<20) + `"}`
	for _, entry := range []struct {
		path    string
		allowed bool
	}{{"/api/rpc", false}, {"/api/data/import", true}} {
		request := httptest.NewRequest("POST", entry.path, strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		_, err := w.body(httptest.NewRecorder(), request)
		if (err == nil) != entry.allowed {
			t.Fatalf("%s: unexpected body limit: %v", entry.path, err)
		}
	}
}

func TestImportRejectsIncompleteSettingsWithoutReplacingBoards(t *testing.T) {
	source := transferServer(t)
	value, err := source.exportData(transferInput("boards", "settings"))
	if err != nil {
		t.Fatal(err)
	}
	target := transferServer(t)
	before := target.workspace.Read()
	incomplete := clone(object(value))
	delete(object(object(object(incomplete["data"])["settings"])["general"])["feedIcon"].(map[string]any), "template")
	input := transferInput("boards", "settings")
	input["file"] = incomplete
	if _, err = target.importData(t.Context(), input); err == nil {
		t.Fatal("incomplete settings were silently repaired")
	}
	if !reflect.DeepEqual(before, target.workspace.Read()) {
		t.Fatal("incomplete import partially replaced the workspace")
	}
	unsupported := clone(object(value))
	boardID := source.workspace.Read().Data.BoardOrder[0]
	object(object(object(unsupported["data"])["boards"])[boardID])["legacy"] = true
	input["file"] = unsupported
	if _, err = target.importData(t.Context(), input); err == nil {
		t.Fatal("unsupported fields were silently dropped")
	}
	if !reflect.DeepEqual(before, target.workspace.Read()) {
		t.Fatal("unsupported import changed the workspace")
	}
}
func TestSettingsAcceptOnlyCanonicalShortcutChords(t *testing.T) {
	for _, value := range []string{"Mod+K", "Space", "Control+Alt+Shift+F24", "Meta+ArrowLeft", "Shift+?"} {
		if !validShortcut(value) {
			t.Fatalf("canonical shortcut rejected: %s", value)
		}
	}
	for _, value := range []string{"", "esc", "Ctrl+K", "Cmd+K", "Option+K", "mod+K", "Mod+Mod+K", "NotAHotkey", "Mod+", "Mod+F25"} {
		if validShortcut(value) {
			t.Fatalf("noncanonical shortcut accepted: %s", value)
		}
	}
}
