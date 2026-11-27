package server

import (
	"fmt"
	"slices"
	"strconv"
	"strings"
	"unicode"
)

func (s *Server) patchSettings(patch Object) (any, error) {
	return s.workspace.updateConfig(func(config *persistedConfig, data ApplicationData) error {
		var err error
		config.Settings, err = applySettings(data, config.Settings, patch)
		return err
	})
}
func validatedSettings(data ApplicationData, settings Object) (Object, error) {
	if number(settings["version"]) != number(contracts.Defaults["version"]) {
		return nil, fail("WORKSPACE_INVALID_DATA", "Unsupported settings version")
	}
	if len(settings) != len(contracts.Defaults) {
		return nil, fail("WORKSPACE_INVALID_DATA", "Incomplete Workspace settings")
	}
	patch := clone(settings)
	delete(patch, "version")
	// Apply the default to workspaces and exports saved before this setting existed.
	appearance := object(patch["appearance"])
	if _, ok := appearance["timelineScrollAnchoring"]; !ok {
		appearance["timelineScrollAnchoring"] = object(contracts.Defaults["appearance"])["timelineScrollAnchoring"]
	}
	for category, defaults := range contracts.Defaults {
		if category == "version" {
			continue
		}
		current, expected := object(patch[category]), object(defaults)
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
	return applySettings(data, contracts.Defaults, patch)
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

func applySettings(data ApplicationData, current, patch Object) (Object, error) {
	settings := clone(current)
	for category, values := range patch {
		if category != "appearance" && category != "general" && category != "shortcuts" && category != "desktop" {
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
			case "appearance.layoutDensity":
				valid = value == "comfortable" || value == "standard" || value == "compact"
			case "appearance.timelineScrollAnchoring":
				_, valid = value.(bool)
			case "appearance.appIconColor":
				color, ok := value.(string)
				valid = ok && slices.Contains(contracts.Colors, color)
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
				value = number(value)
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
			case "desktop.zoom":
				v, ok := value.(float64)
				valid = ok && v >= .5 && v <= 2
			case "desktop.readerSites":
				sites, ok := value.(map[string]any)
				valid = ok && len(sites) <= 10000
				for site, enabled := range sites {
					_, ok := enabled.(bool)
					if !ok || site == "" || len(site) > 253 || strings.ContainsAny(site, "/?#@ \t\r\n") {
						valid = false
					}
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
