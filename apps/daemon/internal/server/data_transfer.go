package server

import (
	"bytes"
	"encoding/json"
)

const portableDataKind = "newsnext-user-data"
const portableDataVersion = 10

func portableSlices(input Object) (map[string]bool, error) {
	values, ok := input["slices"].([]any)
	if !ok || len(values) == 0 {
		return nil, invalid("Select data to transfer")
	}
	selected := map[string]bool{}
	for _, value := range values {
		name, ok := value.(string)
		if !ok || (name != "settings" && name != "boards") || selected[name] {
			return nil, invalid("Invalid data selection")
		}
		selected[name] = true
	}
	return selected, nil
}
func (s *Server) exportData(input Object) (any, error) {
	selected, err := portableSlices(input)
	if err != nil {
		return nil, err
	}
	state := s.workspace.Read()
	data := Object{}
	if selected["boards"] {
		data = jsonValue(state.Data)
	}
	if selected["settings"] {
		data["settings"] = state.Settings
	}
	return Object{"kind": portableDataKind, "version": portableDataVersion, "data": data}, nil
}
func (s *Server) importData(input Object) (any, error) {
	selected, err := portableSlices(input)
	if err != nil {
		return nil, err
	}
	envelope := object(input["file"])
	if envelope["kind"] != portableDataKind || number(envelope["version"]) != portableDataVersion {
		return nil, invalid("Unsupported data file")
	}
	imported, ok := envelope["data"].(map[string]any)
	if !ok {
		return nil, invalid("Invalid data file")
	}
	return s.workspace.Mutate(func(state *workspaceFile) (any, error) {
		found := false
		if selected["boards"] && imported["version"] != nil {
			fields := clone(imported)
			delete(fields, "settings")
			encoded, err := json.Marshal(fields)
			if err != nil {
				return nil, err
			}
			var data ApplicationData
			decoder := json.NewDecoder(bytes.NewReader(encoded))
			decoder.DisallowUnknownFields()
			if err = decoder.Decode(&data); err != nil {
				return nil, invalid("Invalid application data")
			}
			if err = validateData(data); err != nil {
				return nil, err
			}
			state.Data = data
			found = true
		}
		if selected["settings"] && imported["settings"] != nil {
			settings, ok := imported["settings"].(map[string]any)
			if !ok {
				return nil, invalid("Invalid settings")
			}
			next, err := validatedSettings(state.Data, settings)
			if err != nil {
				return nil, err
			}
			state.Settings = next
			found = true
		}
		if !found {
			return nil, invalid("Selected data is missing from the file")
		}
		general := object(state.Settings["general"])
		if id := text(general["defaultBoardId"]); id != "" {
			if _, exists := state.Data.Boards[id]; !exists {
				general["defaultBoardId"] = nil
			}
		}
		return State{Revision: state.Revision + 1, Data: state.Data, Settings: state.Settings}, nil
	})
}
func (s *Server) resetData(input Object) (any, error) {
	name := text(input["boardName"])
	if name == "" {
		return nil, invalid("Board name is required")
	}
	return s.workspace.Mutate(func(state *workspaceFile) (any, error) {
		boardID := id()
		board := Board{Name: name, Color: "red", CreatedAt: now(), Layer: "now"}
		board.Now.LiveCards = []string{}
		board.Next.LiveWidgets = []string{}
		state.Data = ApplicationData{Version: 14, BoardOrder: []string{boardID}, Boards: map[string]Board{boardID: board}, LiveCards: map[string]Card{}, LiveWidgets: map[string]Widget{}}
		state.Settings = clone(contracts.Defaults)
		return State{Revision: state.Revision + 1, Data: state.Data, Settings: state.Settings}, nil
	})
}
