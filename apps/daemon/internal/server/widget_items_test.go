package server

import (
	"path/filepath"
	"testing"

	"newsnext/server/internal/script"
)

func TestWidgetItemMaterializationPreservesEnvelopes(t *testing.T) {
	item := Object{"title": []any{"Article"}, "url": "https://example.com/article", "content": Object{"text": "Original body"}}
	envelope := Object{"value": item, "feedId": "rss:feed", "metadata": Object{"title": []any{"Source"}}}
	for _, entry := range []Object{item, envelope} {
		result, err := materializeWidgetItems(Object{"items": []any{entry}})
		if err != nil {
			t.Fatal(err)
		}
		actual := object(array(result["items"])[0])
		if canonical(actual["value"]) != canonical(item) {
			t.Fatalf("Item was lost or double-wrapped: %s", raw(actual))
		}
		if entry["feedId"] != nil && canonical(actual) != canonical(envelope) {
			t.Fatalf("Envelope identity was lost: %s", raw(actual))
		}
		// Passing an already materialized query through a custom loader is idempotent.
		expected := canonical(result)
		again, err := materializeWidgetItems(result)
		if err != nil || canonical(again) != expected {
			t.Fatalf("Repeated materialization changed items: %v %s", err, raw(again))
		}
	}
}

func TestWidgetScriptPassThroughSnapshot(t *testing.T) {
	manifest := dataWidget(Object{"manual": Object{}})
	app, directory := widgetTestServer(t, manifest)
	resources, err := filepath.Abs("../../dist")
	if err != nil {
		t.Fatal(err)
	}
	app.engine = script.New(resources)
	t.Cleanup(app.engine.Close)
	if err := writePrivateBytes(filepath.Join(directory, "data.mjs"), []byte(`export const load = (_, { queries }) => ({ previews: queries.feed })`)); err != nil {
		t.Fatal(err)
	}
	object(manifest["loader"])["type"] = "custom"
	object(manifest["loader"])["load"] = "./data.mjs#load"
	if err := writePrivate(filepath.Join(directory, "widget.json"), manifest); err != nil {
		t.Fatal(err)
	}
	item := Object{"title": []any{"Article"}, "url": "https://example.com/article", "content": Object{"text": "Original body"}}
	if err := writePrivate(filepath.Join(directory, "data.json"), Object{"items": []any{item}}); err != nil {
		t.Fatal(err)
	}
	for _, snapshot := range []bool{false, true} {
		result, err := app.widgets.execute(t.Context(), "example", nil, Object{}, snapshot, "manual")
		if err != nil {
			t.Fatal(err)
		}
		queries := object(object(result)["data"])
		if _, retained := queries["feed"]; retained {
			t.Fatalf("Widget leaked input-only query into its result (snapshot=%v)", snapshot)
		}
		entry := object(array(object(queries["previews"])["items"])[0])
		if canonical(entry["value"]) != canonical(item) {
			t.Fatalf("Script/snapshot added an envelope (snapshot=%v): %s", snapshot, raw(entry))
		}
	}
}

func TestWidgetItemMaterializationRejectsNestedEnvelopes(t *testing.T) {
	for _, value := range []any{nil, "not an item", Object{"value": Object{"url": "https://example.com/article"}}} {
		if _, err := materializeWidgetItems(Object{"items": []any{Object{"value": value}}}); err == nil {
			t.Fatalf("Accepted an invalid item envelope: %s", raw(value))
		}
	}
}
