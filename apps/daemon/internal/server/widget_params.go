package server

import (
	"context"
	"fmt"
	"hash/fnv"
	"maps"
	"slices"

	"newsnext/server/internal/feedvalue"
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
		if implicitWidgetQuery(object(raw)) {
			return true
		}
	}
	return false
}

func implicitWidgetQuery(query Object) bool {
	return query["type"] != "file" && len(stringArray(query["boardIds"])) == 0 && len(stringArray(query["cardIds"])) == 0
}

func widgetCards(manifest Object, board Board) []string {
	if widgetUsesBoard(manifest) {
		return board.Now.LiveCards
	}
	return nil
}

// Match the Web host's widgetInputKey without broadcasting parameter values.
// This is only a notification hint. Snapshot reads always resolve the full scope.
func widgetInputKey(cards []string, params Object, connectionID string) string {
	entries := make([]any, 0, len(params))
	for _, name := range slices.Sorted(maps.Keys(params)) {
		value := params[name]
		if n, ok := value.(float64); ok {
			value = feedvalue.String(n)
		}
		entries = append(entries, []any{name, value})
	}
	hash := fnv.New64a()
	hash.Write([]byte(canonical([]any{cards, entries, connectionID})))
	return fmt.Sprintf("%016x", hash.Sum64())
}

// Saved selections follow card identities across Boards. Standalone SDK calls
// have no placement and resolve selections within their explicit card scope.
func resolveWidgetInputs(ctx context.Context, manifest, overrides Object, cards []string, available map[string]Card) ([]string, Object, error) {
	cards = append([]string{}, cards...)
	slices.Sort(cards)
	cards = slices.Compact(cards)
	params := Object{}
	scope := cards
	for name, raw := range object(manifest["params"]) {
		def := object(raw)
		value, ok := overrides[name]
		if def["type"] != "liveCards" {
			// The manifest already contains normalized ordinary defaults.
			if value == nil {
				params[name] = def["default"]
				continue
			}
			parsed, err := parseFeedParam(ctx, def, value)
			if err != nil {
				return nil, nil, err
			}
			params[name] = parsed
			continue
		}
		if !ok {
			value = def["default"]
		}
		rule := object(value)
		if rule["type"] == "board" {
			params[name] = cards
			continue
		}
		// Standalone SDK requests may supply resolved IDs. Placements store rules.
		if rule["type"] == "cards" {
			value = rule["cardIds"]
		} else if available != nil {
			return nil, nil, invalid("Invalid LiveCards selection")
		}
		switch value.(type) {
		case []any, []string:
		default:
			return nil, nil, invalid("Invalid LiveCards selection")
		}
		selected := []string{}
		for _, id := range stringArray(value) {
			_, found := available[id]
			if available == nil {
				_, found = slices.BinarySearch(cards, id)
			}
			if found {
				selected = append(selected, id)
			}
		}
		slices.Sort(selected)
		selected = slices.Compact(selected)
		params[name] = selected
		// Only the reserved cards parameter scopes implicit History queries.
		if name == "cards" {
			scope = selected
		}
	}
	return scope, params, ctx.Err()
}

// The general History SDK treats an omitted scope as global. An explicitly
// empty Widget selection must never broaden to the whole workspace.
func emptyWidgetSearch(request Object) bool {
	return request["method"] == "history.search" && request["cardIds"] != nil && len(stringArray(request["cardIds"])) == 0
}
func emptyWidgetPage() Object { return Object{"items": []any{}, "hasMore": false} }
