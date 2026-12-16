package server

import (
	"context"
	"slices"
)

func ordinaryWidgetParams(manifest Object) Object {
	defs := Object{}
	for name, raw := range object(manifest["params"]) {
		if object(raw)["type"] != "liveCards" {
			defs[name] = raw
		}
	}
	return defs
}

func widgetUsesBoard(manifest Object) bool {
	for _, def := range object(manifest["params"]) {
		if object(def)["type"] == "liveCards" {
			return true
		}
	}
	if object(manifest["on"])["data_changed"] != nil {
		return true
	}
	for _, raw := range object(object(manifest["loader"])["queries"]) {
		q := object(raw)
		if q["type"] != "file" && len(stringArray(q["boardIds"])) == 0 && len(stringArray(q["cardIds"])) == 0 {
			return true
		}
	}
	return false
}

func widgetCards(manifest Object, board Board) []string {
	if widgetUsesBoard(manifest) {
		return slices.Clone(board.Now.LiveCards)
	}
	return []string{}
}

func resolveWidgetParams(ctx context.Context, manifest, overrides Object, cards []string) (Object, error) {
	params, err := normalizeFeedParams(ctx, Object{"params": ordinaryWidgetParams(manifest)}, overrides)
	if err != nil {
		return nil, err
	}
	for name, raw := range object(manifest["params"]) {
		def := object(raw)
		if def["type"] != "liveCards" {
			continue
		}
		rule, ok := overrides[name]
		if !ok {
			rule = def["default"]
		}
		ids := []string{}
		switch rule.(type) {
		case []any, []string: // Already resolved by the view or scheduler.
			ids = stringArray(rule)
		default:
			switch object(rule)["type"] {
			case "board":
				ids = cards
			case "cards":
				ids = stringArray(object(rule)["cardIds"])
			default:
				return nil, invalid("Invalid LiveCards selection")
			}
		}
		selected := []string{}
		for _, id := range ids {
			if slices.Contains(cards, id) {
				selected = append(selected, id)
			}
		}
		slices.Sort(selected)
		params[name] = slices.Compact(selected)
	}
	return params, nil
}

// The general History SDK treats an omitted scope as global. An explicitly
// empty Widget selection must never broaden to the whole workspace.
func emptyWidgetSearch(request Object) bool {
	return request["method"] == "history.search" && request["cardIds"] != nil && len(stringArray(request["cardIds"])) == 0
}
func emptyWidgetPage() Object { return Object{"items": []any{}, "hasMore": false} }
