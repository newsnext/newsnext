package server

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func writePreviewManifest(t *testing.T, source Object) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "example.json")
	if err := writePrivate(path, source); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestSplitFeedTarget(t *testing.T) {
	if path, id := splitFeedTarget("github:issues"); path != "" || id != "github:issues" {
		t.Fatalf("Installed ID changed: %q %q", path, id)
	}
	dir := filepath.Join(t.TempDir(), "draft:github")
	if path, id := splitFeedTarget(dir + ":issues"); path != dir || id != "issues" {
		t.Fatalf("Split the wrong colon: %q %q", path, id)
	}
}

func TestFeedInspectDoesNotExecuteCallbacks(t *testing.T) {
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
	for _, id := range []string{"example:feed", directory + ":feed", writePreviewManifest(t, source) + ":feed"} {
		value, err := service.dispatch(t.Context(), "feed.inspect", Object{"feedId": id})
		if err != nil {
			t.Fatal(err)
		}
		if err := validateOutput("feed.inspect", jsonValueForSchema(value)); err != nil {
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
			t.Fatal("Registered and local inspection differ")
		}
	}
	if canonical(source) != before {
		t.Fatal("Inspection mutated the supplied definition")
	}
	if _, err := service.dispatch(context.Background(), "feed.inspect", Object{"feedId": "example:missing"}); err == nil {
		t.Fatal("Missing Feed accepted")
	}
	for _, id := range []string{"relative/source.json:feed", directory, directory + ":", filepath.Join(directory, "missing.json") + ":feed"} {
		if _, err := service.dispatch(t.Context(), "feed.inspect", Object{"feedId": id}); err == nil {
			t.Fatalf("Accepted invalid Source preview: %v", id)
		}
	}
}
