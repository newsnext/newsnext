package server

import (
	"context"
	"maps"
	"slices"
	"time"

	"github.com/MoeForge/moego/json"
)

// The Web host supplies the placement identity. Never accept
// a module reference, resolved params or storage namespace from a frame.
func (s *Server) widgetInstanceCall(ctx context.Context, input Object) (any, error) {
	instance, definition := text(input["liveWidgetId"]), text(input["widgetId"])
	widget, values, revision, err := s.workspace.widgetValues(instance, definition)
	if err != nil {
		return nil, err
	}
	directory := s.widgets.directory(definition)
	manifest, err := s.widgets.manifest(directory)
	if err != nil {
		return nil, err
	}
	if text(object(manifest["view"])["entry"]) == "" {
		return nil, invalid("Widget has no custom view")
	}
	key := text(input["key"])
	switch input["method"] {
	case "instance.get", "instance.set", "instance.delete":
		if !validStorageKey(key) {
			return nil, invalid("Invalid Widget storage key")
		}
		if input["method"] == "instance.get" {
			return s.projectNews(ctx, values[key])
		}
		if input["method"] == "instance.delete" {
			delete(values, key)
		} else {
			value, ok := input["value"]
			if !ok {
				return nil, invalid("Missing Widget storage value")
			}
			values[key] = value
		}
		return nil, s.workspace.saveWidgetValues(ctx, instance, widget, revision, values, []string{key})
	case "instance.execute":
		if s.workspace.readonly {
			return nil, fail("READ_ONLY", "Widget actions are unavailable in read-only mode")
		}
		ref := text(object(manifest["actions"])[text(input["name"])])
		if ref == "" {
			return nil, fail("FORBIDDEN", "Unknown Widget action")
		}
		data := s.workspace.readData()
		boardID, _ := nextLayer.locate(data, instance)
		cards := widgetCards(manifest, data.Boards[boardID])
		_, params, err := resolveWidgetInputs(ctx, manifest, object(widget.Patch["params"]), cards, data.LiveCards)
		if err != nil {
			return nil, err
		}
		manifest = maps.Clone(manifest)
		manifest["loader"] = Object{"type": "custom", "load": ref}
		ctx, cancel := context.WithTimeout(ctx, 55*time.Second)
		defer cancel()
		scope := Object{"widgetId": definition, "liveWidgetId": instance, "values": values, "input": input["input"]}
		output, err := s.widgets.loadWidget(ctx, directory, manifest, params, scope, s.browsers.Capture(widget.BrowserConnectionID), nil)
		if err != nil {
			return nil, err
		}
		if err := checkLoaderDependencies(output.Dependencies); err != nil {
			return nil, err
		}
		var result struct {
			Result any    `json:"result"`
			Values Object `json:"values"`
		}
		if err := json.Unmarshal(output.Value, &result); err != nil {
			return nil, err
		}
		if err := validateWidgetStorage(result.Values); err != nil {
			return nil, err
		}
		keys := []string{}
		for key, value := range result.Values {
			if prev, ok := values[key]; !ok || canonical(value) != canonical(prev) {
				keys = append(keys, key)
			}
		}
		for key := range values {
			if _, ok := result.Values[key]; !ok {
				keys = append(keys, key)
			}
		}
		if len(keys) > 0 {
			slices.Sort(keys)
			if err := s.workspace.saveWidgetValues(ctx, instance, widget, revision, result.Values, keys); err != nil {
				return nil, err
			}
		} else if err := s.workspace.checkWidgetBrowser(instance, definition, widget.BrowserConnectionID); err != nil {
			return nil, err
		}
		return s.projectNews(ctx, result.Result)
	}
	return nil, fail("FORBIDDEN", "Unknown Widget operation")
}
