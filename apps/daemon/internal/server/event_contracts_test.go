package server

import (
	_ "embed"
	"fmt"
	"reflect"
	"sync"
	"testing"

	"github.com/MoeForge/moego/json"
	"github.com/santhosh-tekuri/jsonschema/v6"
)

//go:embed testdata/events.gen.json
var eventJSON []byte

// Compile the public Action descriptors as standalone schemas, just as a
// client of actions.list would. Event schemas are also checked only in tests.
var outputSchemas = sync.OnceValues(func() (map[string]*jsonschema.Schema, error) {
	if err := initializeContracts(); err != nil {
		return nil, err
	}
	var events Object
	if err := json.Unmarshal(eventJSON, &events); err != nil {
		return nil, err
	}
	defs := map[string]Object{}
	for name, event := range events {
		defs["event."+name] = object(inlineShared(event, contracts.Shared))
	}
	for _, action := range contracts.Actions {
		defs[action.Name] = action.Output
	}
	result := map[string]*jsonschema.Schema{}
	for name, def := range defs {
		schema, err := compileContract(name, def)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", name, err)
		}
		result[name] = schema
	}
	return result, nil
})

func validateOutput(name string, value any) error {
	outputs, err := outputSchemas()
	if err != nil {
		return err
	}
	if outputs[name] == nil {
		return fmt.Errorf("unknown output %s", name)
	}
	return outputs[name].Validate(value)
}

func TestPublishedEventsUseSharedPayloadContracts(t *testing.T) {
	if err := initializeContracts(); err != nil {
		t.Fatal(err)
	}
	names := []string{}
	check := func(event Event) {
		t.Helper()
		if err := validateOutput("event."+event.Name, jsonValueForSchema(event.Payload)); err != nil {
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
