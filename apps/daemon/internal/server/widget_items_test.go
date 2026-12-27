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
		result := Object{"items": []any{entry}}
		if err := prepareWidgetItems(result, false); err != nil {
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
		if err := prepareWidgetItems(result, false); err != nil || canonical(result) != expected {
			t.Fatalf("Repeated materialization changed items: %v %s", err, raw(result))
		}
	}
}

func TestWidgetEntryOrder(t *testing.T) {
	original := func(feed string, position int) Object {
		return Object{"feedId": feed, "position": position, "value": Object{"title": []any{"Stored"}}}
	}
	for _, tc := range []struct {
		name string
		rows []any
		want []int
	}{
		{"forwarded", []any{original("a", 2), original("a", 7)}, []int{2, 7}},
		{"merged", []any{original("a", 2), original("b", 7)}, []int{1, 2}},
		{"reordered", []any{original("a", 7), original("a", 2)}, []int{1, 2}},
		{"duplicate", []any{original("a", 1), original("a", 1)}, []int{1, 2}},
		{"mixed", []any{original("a", 7), Object{"title": "Fresh"}}, []int{1, 2}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			page := Object{"items": tc.rows}
			for range 2 {
				if err := prepareWidgetOutput(Object{"preset": "live-card", "presentation": "ranking"}, page); err != nil {
					t.Fatal(err)
				}
				for i, v := range tc.rows {
					row := object(v)
					item := object(row["value"])
					if number(row["position"]) != float64(tc.want[i]) || item["position"] != nil || item["title"] == nil {
						t.Fatalf("incorrect entry: %s", raw(row))
					}
				}
			}
		})
	}
}

func TestWidgetScriptPassThroughSnapshot(t *testing.T) {
	manifest := dataWidget(Object{})
	app, directory := widgetTestServer(t, manifest)
	resources, err := filepath.Abs("../../dist")
	if err != nil {
		t.Fatal(err)
	}
	app.engine = script.New(resources)
	t.Cleanup(app.engine.Close)
	if err := writePrivateBytes(filepath.Join(directory, "data.js"), []byte(`export const load = (_, { queries }) => ({ previews: queries.feed })`)); err != nil {
		t.Fatal(err)
	}
	object(manifest["loader"])["type"] = "custom"
	object(manifest["loader"])["load"] = "./data.js#load"
	if err := writePrivate(filepath.Join(directory, "widget.json"), manifest); err != nil {
		t.Fatal(err)
	}
	item := Object{"title": []any{"Article"}, "url": "https://example.com/article", "content": Object{"text": "Original body"}}
	if err := writePrivate(filepath.Join(directory, "data.json"), Object{"items": []any{item}}); err != nil {
		t.Fatal(err)
	}
	for _, snapshot := range []bool{false, true} {
		result, err := app.widgets.execute(t.Context(), widgetDataRequest{widgetID: "example", snapshot: snapshot})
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
		if err := prepareWidgetItems(Object{"items": []any{Object{"value": value}}}, false); err == nil {
			t.Fatalf("Accepted an invalid item envelope: %s", raw(value))
		}
	}
}
