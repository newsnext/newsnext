package server

import (
	"fmt"
	"strings"
	"unicode"
)

func (s *Server) patchSettings(patch Object) (any, error) {
	return s.workspace.Mutate(func(state *workspaceFile) (any, error) {
		settings, err := applySettings(state.Data, state.Settings, patch)
		if err != nil {
			return nil, err
		}

		state.Settings = settings
		return State{Revision: state.Revision + 1, Data: state.Data, Settings: settings}, nil
	})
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
			switch strings.ToLower(part) {
			case "mod", "meta", "cmd", "command", "control", "ctrl", "alt", "option", "shift":
			default:
				return false
			}
			if seen[strings.ToLower(part)] {
				return false
			}
			seen[strings.ToLower(part)] = true
		}
	}
	return true
}

func applySettings(data ApplicationData, current, patch Object) (Object, error) {
	settings := clone(current)
	for category, values := range patch {
		if category != "appearance" && category != "general" && category != "shortcuts" {
			return nil, invalid("Unknown settings category")
		}
		changes, ok := values.(map[string]any)
		if !ok {
			return nil, invalid("Settings patch must contain objects")
		}
		target := clone(object(settings[category]))
		for key, value := range changes {
			valid := false
			switch category + "." + key {
			case "appearance.localePreference":
				valid = value == "system" || value == "en" || value == "zh-CN" || value == "zh-TW"
			case "appearance.themeMode":
				valid = value == "system" || value == "light" || value == "dark"
			case "appearance.fontFamily":
				v, ok := value.(string)
				valid = ok && len([]rune(v)) <= 200
				for _, r := range v {
					if unicode.IsControl(r) {
						valid = false
					}
				}
				value = strings.TrimSpace(v)
			case "appearance.fontSize":
				valid = checkInteger(value, 12, 24) == nil
			case "general.defaultBoardId":
				if value == nil {
					valid = true
				} else if id, ok := value.(string); ok {
					_, valid = data.Boards[id]
				}
			case "general.linkOpening":
				valid = value == "peek" || value == "system"
			case "general.feedIcon":
				definition, ok := value.(map[string]any)
				if !ok {
					return nil, invalid("Invalid feed icon settings")
				}
				icon := clone(object(target[key]))
				for name, setting := range definition {
					if name == "source" {
						if setting != "faviconIm" && setting != "google" && setting != "vemetric" && setting != "duckDuckGo" && setting != "custom" {
							return nil, invalid("Invalid icon provider")
						}
					} else if name == "template" {
						if _, ok := setting.(string); !ok {
							return nil, invalid("Invalid icon template")
						}
					} else {
						return nil, invalid("Unknown icon setting")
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
				return nil, invalid(fmt.Sprintf("Invalid setting %s.%s", category, key))
			}
			target[key] = value
		}
		settings[category] = target
	}
	return settings, nil
}
