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
		q := object(raw)
		if q["type"] != "file" && len(stringArray(q["boardIds"])) == 0 && len(stringArray(q["cardIds"])) == 0 {
			return true
		}
	}
	return false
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

// Canonicalize the scope once, before resolving selections, cache keys and updates.
func resolveWidgetInputs(ctx context.Context, manifest, overrides Object, cards []string) ([]string, Object, error) {
	cards = append([]string{}, cards...)
	slices.Sort(cards)
	cards = slices.Compact(cards)
	params, err := normalizeFeedParams(ctx, Object{"params": ordinaryWidgetParams(manifest)}, overrides)
	if err != nil {
		return nil, nil, err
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
		var ids []string
		switch rule.(type) {
		case []any, []string: // Already resolved by the view or scheduler.
			ids = stringArray(rule)
		default:
			switch object(rule)["type"] {
			case "board":
				params[name] = cards
				continue
			case "cards":
				ids = stringArray(object(rule)["cardIds"])
			default:
				return nil, nil, invalid("Invalid LiveCards selection")
			}
		}
		selected := []string{}
		for _, id := range ids {
			if _, found := slices.BinarySearch(cards, id); found {
				selected = append(selected, id)
			}
		}
		slices.Sort(selected)
		params[name] = slices.Compact(selected)
	}
	return cards, params, nil
}

// The general History SDK treats an omitted scope as global. An explicitly
// empty Widget selection must never broaden to the whole workspace.
func emptyWidgetSearch(request Object) bool {
	return request["method"] == "history.search" && request["cardIds"] != nil && len(stringArray(request["cardIds"])) == 0
}
func emptyWidgetPage() Object { return Object{"items": []any{}, "hasMore": false} }
