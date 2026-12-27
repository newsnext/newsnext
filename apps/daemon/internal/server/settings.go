package server

import (
	"context"
	"fmt"
	"maps"
	"strconv"
	"strings"
	"unicode"
)

func (s *Server) patchSettings(patch Object) (any, error) {
	return s.workspace.updateConfig(func(config *persistedConfig, data ApplicationData) error {
		return applySettings(data, config.Settings, patch)
	})
}
func validatedSettings(data ApplicationData, settings Object) (Object, error) {
	if number(settings["version"]) != number(contracts.Defaults["version"]) {
		return nil, fail("WORKSPACE_INVALID_DATA", "Unsupported settings version")
	}
	if len(settings) != len(contracts.Defaults) {
		return nil, fail("WORKSPACE_INVALID_DATA", "Incomplete Workspace settings")
	}
	for category, defaults := range contracts.Defaults {
		if category == "version" {
			continue
		}
		current, expected := object(settings[category]), object(defaults)
		if len(current) != len(expected) {
			return nil, fail("WORKSPACE_INVALID_DATA", "Incomplete Workspace settings")
		}
		for key := range expected {
			if _, ok := current[key]; !ok {
				return nil, fail("WORKSPACE_INVALID_DATA", "Incomplete Workspace settings")
			}
		}
	}
	icon := object(object(settings["general"])["feedIcon"])
	if len(icon) != 2 || icon["source"] == nil || icon["template"] == nil {
		return nil, fail("WORKSPACE_INVALID_DATA", "Incomplete Feed icon settings")
	}
	patch := maps.Clone(settings)
	delete(patch, "version")
	validated := clone(contracts.Defaults)
	if err := applySettings(data, validated, patch); err != nil {
		return nil, err
	}
	return validated, nil
}

func validShortcut(value string) bool {
	if value == "" || len(value) > 200 {
		return false
	}
	parts := strings.Split(value, "+")
	seen := map[string]bool{}
	for index, part := range parts {
		if strings.TrimSpace(part) != part || part == "" {
			return false
		}
		if index < len(parts)-1 {
			switch part {
			case "Mod", "Meta", "Control", "Alt", "Shift":
			default:
				return false
			}
			if seen[part] {
				return false
			}
			seen[part] = true
		}
	}
	key := parts[len(parts)-1]
	if len(key) == 1 {
		return key[0] >= 'A' && key[0] <= 'Z' || key[0] >= '0' && key[0] <= '9' || strings.ContainsRune("-=,./;'[]\\`?!@#$%^&*()_{}|:\"<>~", rune(key[0]))
	}
	switch key {
	case "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown", "Enter", "Escape", "Space", "Tab", "Backspace", "Delete", "Insert":
		return true
	}
	if strings.HasPrefix(key, "F") {
		number, err := strconv.Atoi(key[1:])
		return err == nil && number >= 1 && number <= 24 && key == fmt.Sprintf("F%d", number)
	}
	return false
}

// Both callers supply a private settings snapshot.
func applySettings(data ApplicationData, settings, patch Object) error {
	for category, values := range patch {
		if category != "appearance" && category != "general" && category != "shortcuts" {
			return invalid("Unknown settings category")
		}
		changes, ok := values.(map[string]any)
		if !ok {
			return invalid("Settings patch must contain objects")
		}
		target := object(settings[category])
		if category == "appearance" {
			if err := validate("settings.appearancePatch", changes); err != nil {
				return err
			}
			maps.Copy(target, changes)
			if font, ok := changes["fontFamily"].(string); ok {
				if strings.ContainsFunc(font, unicode.IsControl) {
					return invalid("Invalid setting appearance.fontFamily")
				}
				target["fontFamily"] = strings.TrimSpace(font)
			}
			if size, ok := changes["fontSize"]; ok {
				target["fontSize"] = number(size)
			}
			continue
		}
		for key, value := range changes {
			valid := false
			switch category + "." + key {
			case "general.blockRules":
				// The Workspace validates and compiles these before committing.
				valid = true
			case "general.defaultBoardId":
				if value == nil {
					valid = true
				} else if id, ok := value.(string); ok {
					_, valid = data.Boards[id]
				}
			case "general.feedIcon":
				definition, ok := value.(map[string]any)
				if !ok {
					return invalid("Invalid feed icon settings")
				}
				icon := object(target[key])
				for name, setting := range definition {
					if name == "source" {
						if setting != "faviconIm" && setting != "google" && setting != "vemetric" && setting != "duckDuckGo" && setting != "custom" {
							return invalid("Invalid icon provider")
						}
					} else if name == "template" {
						if _, ok := setting.(string); !ok {
							return invalid("Invalid icon template")
						}
					} else {
						return invalid("Unknown icon setting")
					}
					icon[name] = setting
				}
				value = icon
				valid = true
			case "shortcuts.search", "shortcuts.toggleNextLayer":
				if value == nil {
					valid = true
				} else if chord, ok := value.(string); ok {
					valid = validShortcut(chord)
				}
			}
			if !valid {
				return invalid(fmt.Sprintf("Invalid setting %s.%s", category, key))
			}
			target[key] = value
		}
	}
	return nil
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
