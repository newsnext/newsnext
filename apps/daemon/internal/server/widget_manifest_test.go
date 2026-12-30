package server

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestWidgetManifestChangesBeforeCatalogRefresh(t *testing.T) {
	manifest := dataWidget(Object{})
	manifest["params"] = Object{"topic": Object{"title": "Topic", "type": "text", "default": "first", "validate": Object{"regex": "^[a-z]+$"}}}
	app, dir := widgetTestServer(t, manifest)
	req := widgetDataRequest{widgetID: "example"}
	if _, err := app.widgets.execute(t.Context(), req); err != nil {
		t.Fatal(err)
	}
	req.snapshot = true
	path := filepath.Join(dir, "widget.json")
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	original, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	// Keep the inode, length and modification time identical to the published file.
	for _, topic := range []string{"other", "12345", "first"} {
		body := bytes.Replace(original, []byte("first"), []byte(topic), 1)
		if err := os.WriteFile(path, body, 0600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(path, info.ModTime(), info.ModTime()); err != nil {
			t.Fatal(err)
		}
		saved, err := app.widgets.execute(t.Context(), req)
		if topic == "12345" {
			if err == nil || saved != nil {
				t.Fatal("Invalid default reused the published definition")
			}
		} else if err != nil || (saved != nil) != (topic == "first") {
			t.Fatalf("Default %q returned %v, %v", topic, saved, err)
		}
		entry := app.widgets.Entries()[0]
		if object(object(entry["params"])["topic"])["default"] != "first" {
			t.Fatal("An unpublished change leaked into the catalog")
		}
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if _, err := app.widgets.execute(t.Context(), req); err == nil {
		t.Fatal("Removed Widget returned its old snapshot")
	}
}

func widgetWithFiles(t testing.TB) (*widgets, string) {
	t.Helper()
	app, dir := widgetTestServer(t, dataWidget(Object{}))
	manifest := Object{"title": "Notes", "icon": "./icon.svg", "view": Object{"entry": "view.js"},
		"loader": Object{"type": "custom", "load": "./data.js#load"}, "actions": Object{"save": "./action.js#save"}}
	for _, name := range []string{"icon.svg", "view.js", "data.js", "action.js"} {
		if err := os.WriteFile(filepath.Join(dir, name), nil, 0600); err != nil {
			t.Fatal(err)
		}
	}
	path := filepath.Join(dir, "widget.json")
	if err := writePrivate(path, manifest); err != nil {
		t.Fatal(err)
	}
	if err := app.widgets.Refresh(t.Context()); err != nil || len(app.widgets.Entries()) != 1 {
		t.Fatal("Missing Widget", err)
	}
	return app.widgets, dir
}

func TestWidgetManifestRechecksFiles(t *testing.T) {
	widgets, dir := widgetWithFiles(t)
	for _, name := range []string{"icon.svg", "view.js", "data.js", "action.js"} {
		file := filepath.Join(dir, name)
		if err := os.Remove(file); err != nil {
			t.Fatal(err)
		}
		if _, err := widgets.manifest(dir); err == nil {
			t.Fatalf("Missing %s was accepted", name)
		}
		if err := os.WriteFile(file, nil, 0600); err != nil {
			t.Fatal(err)
		}
	}
}

func TestWidgetValidationChecksFileQueries(t *testing.T) {
	app, dir := widgetTestServer(t, dataWidget(Object{}))
	if err := os.Remove(filepath.Join(dir, "data.json")); err != nil {
		t.Fatal(err)
	}
	if err := app.widgets.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	entries, err := app.widgets.Validate("example")
	if err != nil || len(app.widgets.Entries()) != 0 || len(entries) != 1 || entries[0]["valid"] != false || !strings.Contains(text(entries[0]["error"]), "data.json") {
		t.Fatalf("Missing query file: %v, %v", entries, err)
	}
}

func TestWidgetManifestSymlinks(t *testing.T) {
	for _, name := range []string{"widget.json", "assets"} {
		t.Run(name, func(t *testing.T) {
			manifest := dataWidget(Object{})
			manifest["icon"] = "./assets/icon.svg"
			app, dir := widgetTestServer(t, manifest)
			if err := writePrivateBytes(filepath.Join(dir, "assets", "icon.svg"), nil); err != nil {
				t.Fatal(err)
			}
			if err := app.widgets.Refresh(t.Context()); err != nil || len(app.widgets.Entries()) != 1 {
				t.Fatal("Missing Widget", err)
			}
			path := filepath.Join(dir, name)
			inside := path + ".original"
			if err := os.Rename(path, inside); err != nil {
				t.Fatal(err)
			}
			if err := os.Symlink(inside, path); err != nil {
				t.Skipf("Symlinks unavailable: %v", err)
			}
			if _, err := app.widgets.manifest(dir); err != nil {
				t.Fatal(err)
			}
			outside := filepath.Join(filepath.Dir(dir), name)
			if err := os.Rename(inside, outside); err != nil {
				t.Fatal(err)
			}
			if err := os.Symlink(outside, inside); err != nil {
				t.Fatal(err)
			}
			if _, err := app.widgets.manifest(dir); err == nil {
				t.Fatal("Followed a symlink outside the Widget directory")
			}
		})
	}
}

func TestWidgetRefreshUnderLinkedRoot(t *testing.T) {
	app, dir := widgetTestServer(t, dataWidget(Object{"visible": Object{}}))
	root := filepath.Join(t.TempDir(), "widgets")
	if err := os.Symlink(app.Config.Widgets, root); err != nil {
		t.Skipf("Symlinks unavailable: %v", err)
	}
	app.Config.Widgets = root
	request := widgetDataRequest{widgetID: "example", trigger: "visible"}
	if _, err := app.widgets.execute(t.Context(), request); err != nil {
		t.Fatal(err)
	}
	path, err := filepath.EvalSymlinks(filepath.Join(dir, "data.json"))
	if err != nil {
		t.Fatal(err)
	}
	if app.widgets.dependencies[filepath.Join(root, "example")][path] == "" {
		t.Fatal("Missing canonical data file dependency")
	}
	outside := filepath.Join(filepath.Dir(dir), "outside.json")
	if err := os.Rename(path, outside); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, path); err != nil {
		t.Fatal(err)
	}
	if _, err := app.widgets.execute(t.Context(), request); err == nil {
		t.Fatal("A cache hit accepted a data file outside the Widget directory")
	}
	request.snapshot = true
	if saved, err := app.widgets.execute(t.Context(), request); err != nil || saved == nil {
		t.Fatal("Lost the offline snapshot after the input disappeared", err)
	}
}

func BenchmarkWidgetManifest(b *testing.B) {
	manifest := dataWidget(Object{})
	manifest["view"] = Object{"preset": "live-card"}
	manifest["params"] = Object{
		"limit": Object{"title": "Limit", "type": "number", "default": 5, "min": 1, "max": 10},
		"topic": Object{"title": "Topic", "type": "text", "default": " news ", "validate": Object{"regex": "^[a-z]+$"}},
	}
	app, dir := widgetTestServer(b, manifest)
	req := widgetDataRequest{widgetID: "example"}
	if _, err := app.widgets.execute(b.Context(), req); err != nil {
		b.Fatal(err)
	}
	b.Run("definition", func(b *testing.B) {
		b.ReportAllocs()
		for b.Loop() {
			if _, err := app.widgets.manifest(dir); err != nil {
				b.Fatal(err)
			}
		}
	})
	b.Run("custom", func(b *testing.B) {
		widgets, directory := widgetWithFiles(b)
		b.ReportAllocs()
		for b.Loop() {
			if _, err := widgets.manifest(directory); err != nil {
				b.Fatal(err)
			}
		}
	})
	b.Run("snapshot", func(b *testing.B) {
		req.snapshot = true
		b.ReportAllocs()
		for b.Loop() {
			if result, err := app.widgets.execute(b.Context(), req); err != nil || result == nil {
				b.Fatal(result, err)
			}
		}
	})
}
