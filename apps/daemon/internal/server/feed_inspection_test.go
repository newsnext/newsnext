package server

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestDeveloperInspectFeedDoesNotExecuteCallbacks(t *testing.T) {
	cat := testCatalog(t)
	service := &Server{Config: cat.config, catalog: cat, workspace: &Workspace{}}
	directory := filepath.Join(cat.config.Sources, "example")
	if err := os.MkdirAll(directory, 0700); err != nil {
		t.Fatal(err)
	}
	source := Object{"baseUrl": "https://example.test",
		"title": "Example", "color": "blue",
		"snippets": Object{
			"_":      Object{"metadata": Object{"title": []string{"Common"}, "icon": "/icon"}},
			"custom": Object{"loader": Object{"type": "custom", "load": "./never.js#load"}},
		},
		"feeds": []any{Object{"id": "feed", "network": testNetwork("https://example.test", networkExtensionFetch), "use": []string{"custom"}, "omit": []string{"metadata.icon"}, "metadata": Object{"title": []string{"Own"}}}},
	}
	if err := writePrivate(filepath.Join(directory, "source.json"), source); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(directory, "never.js"), []byte(`throw new Error("Inspection must not import this module")`), 0600); err != nil {
		t.Fatal(err)
	}
	if err := cat.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	before := canonical(source)
	var registered any
	for _, input := range []Object{
		{"feedId": "example:feed"},
		{"sourceId": "example", "source": source, "feedId": "feed"},
	} {
		value, err := service.Action(context.Background(), "developer.inspectFeed", input)
		if err != nil {
			t.Fatal(err)
		}
		if err := validateOutput("developer.inspectFeed", jsonValueForSchema(value)); err != nil {
			t.Fatal(err)
		}
		result := object(value)
		if text(result["feedId"]) != "example:feed" || text(object(result["origins"])["/metadata/title"]) != "feed" || text(object(result["origins"])["/loader/load"]) != "snippets.custom" {
			t.Fatalf("Missing expansion provenance: %s", raw(value))
		}
		if canonical(result["omitted"]) != canonical([]string{"/metadata/icon"}) || object(object(result["config"])["metadata"])["icon"] != nil {
			t.Fatalf("Omission was not inspected: %s", raw(value))
		}
		if registered == nil {
			registered = value
		} else if canonical(value) != canonical(registered) {
			t.Fatal("Registered and supplied inspection differ")
		}
	}
	if canonical(source) != before {
		t.Fatal("Inspection mutated the supplied definition")
	}
	if _, err := service.Action(context.Background(), "developer.inspectFeed", Object{"feedId": "example:missing"}); err == nil {
		t.Fatal("Missing Feed accepted")
	}
	if _, err := service.Action(context.Background(), "developer.inspectFeed", Object{"sourceId": "example", "feedId": "feed"}); err == nil {
		t.Fatal("Incomplete supplied-source input accepted")
	}
}
