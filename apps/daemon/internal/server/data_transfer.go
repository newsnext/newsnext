package server

import (
	"context"

	"github.com/MoeForge/moego/json"
)

const portableDataKind = "newsnext-user-data"
const portableDataVersion = 11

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
func (s *Server) importData(ctx context.Context, input Object) (any, error) {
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
	var settings Object
	if selected["settings"] && imported["settings"] != nil {
		settings, ok = imported["settings"].(map[string]any)
		if !ok {
			return nil, invalid("Invalid settings")
		}
	}
	if !selected["boards"] || imported["version"] == nil {
		if settings == nil {
			return nil, invalid("Selected data is missing from the file")
		}
		return s.workspace.updateConfig(func(config *persistedConfig, data ApplicationData) error {
			var err error
			config.Settings, err = validatedSettings(data, settings)
			return err
		})
	}
	fields := clone(imported)
	delete(fields, "settings")
	encoded, err := json.Marshal(fields)
	if err != nil {
		return nil, err
	}
	var data ApplicationData
	if err := decodeStrict(encoded, &data); err != nil {
		return nil, invalid("Invalid application data")
	}
	return s.workspace.Mutate(ctx, func(state *State) (any, error) {
		state.Data = data
		if settings != nil {
			next, err := validatedSettings(data, settings)
			if err != nil {
				return nil, err
			}
			state.Settings = next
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
func (s *Server) resetData(ctx context.Context, input Object) (any, error) {
	name := text(input["boardName"])
	if name == "" {
		return nil, invalid("Board name is required")
	}
	return s.workspace.Mutate(ctx, func(state *State) (any, error) {
		state.Data = newApplicationData(name)
		state.Settings = clone(contracts.Defaults)
		return State{Revision: state.Revision + 1, Data: state.Data, Settings: state.Settings}, nil
	})
}
