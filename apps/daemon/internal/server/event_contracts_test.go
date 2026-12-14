package server

import (
	"reflect"
	"testing"
)

func TestPublishedEventsUseSharedPayloadContracts(t *testing.T) {
	if err := initializeContracts(); err != nil {
		t.Fatal(err)
	}
	names := []string{}
	check := func(event Event) {
		t.Helper()
		if err := validate("event."+event.Name, jsonValueForSchema(event.Payload)); err != nil {
			t.Errorf("%s payload disagrees with its shared contract: %v", event.Name, err)
		}
		names = append(names, event.Name)
	}
	w, err := openWorkspace(t.TempDir(), false, check)
	if err != nil {
		t.Fatal(err)
	}
	defer w.Close()
	if _, err := w.Mutate(t.Context(), func(state *State) (any, error) {
		boardID := state.Data.BoardOrder[0]
		board := state.Data.Boards[boardID]
		board.Name = "Updated Board"
		state.Data.Boards[boardID] = board
		return nil, nil
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := (&Server{workspace: w}).patchSettings(Object{"appearance": Object{"fontSize": 20}}); err != nil {
		t.Fatal(err)
	}
	check(webServerPortEvent(7444))
	logs, err := newLogger(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer logs.close()
	events, cancel := logs.bus.subscribe()
	defer cancel()
	logs.write("info", "newsnext::test", "Contract test")
	check(<-events)
	if !reflect.DeepEqual(names, []string{"state", "settings.changed", "daemon.webServerChanged", "logsChanged"}) {
		t.Fatalf("Unexpected published events: %v", names)
	}
}
