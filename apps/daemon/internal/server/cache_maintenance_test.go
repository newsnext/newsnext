package server

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/MoeForge/moego/json"
	"newsnext/server/internal/script"
)

func TestCacheMaintenancePreservesOfflineSnapshotsAndPrunesOrphans(t *testing.T) {
	app, _ := widgetTestServer(t, dataWidget(Object{"manual": Object{}}))
	data := &app.workspace.state.Data
	for _, id := range []string{"card", "removed"} {
		data.LiveCards[id] = Card{FeedID: "example:feed", HistoryScopeID: id, Patch: Object{}}
	}
	manifest, err := app.widgets.manifest(app.widgets.locations["example"])
	if err != nil {
		t.Fatal(err)
	}
	keys := map[string]string{}
	for _, id := range []string{"card", "removed"} {
		if _, err := app.widgets.execute(t.Context(), "example", []string{id}, Object{}, false, "manual"); err != nil {
			t.Fatal(err)
		}
		key, _, err := widgetCacheKey(*data, "example", manifest, []string{id}, Object{})
		if err != nil {
			t.Fatal(err)
		}
		keys[id] = key
	}
	delete(data.LiveCards, "removed")
	past := now() - 86400000
	for namespace, entries := range map[string]map[string]json.RawMessage{
		"app-card": {"card": raw(Object{"saved": true}), "removed": raw(Object{"saved": true})},
		"app-feed": {"old-result": raw(Object{})},
		"custom":   {"expired": raw(Object{})},
	} {
		ttl := int64(1)
		if namespace == "app-feed" {
			ttl = 30 * 86400000
		}
		if err := app.database.PutCache(t.Context(), namespace, entries, ttl, past); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := app.database.cache.Exec("UPDATE cache_entries SET created_at=?,expires_at=? WHERE namespace='widget-snapshot:'", past, past+1); err != nil {
		t.Fatal(err)
	}
	if err := app.maintainCache(t.Context()); err != nil {
		t.Fatal(err)
	}
	for namespace, key := range map[string]string{"app-feed": "old-result", "custom": "expired", "app-card": "removed", "widget-snapshot:": keys["removed"]} {
		entries, err := app.database.GetCache(t.Context(), namespace, []string{key}, true)
		if err != nil || len(entries) != 0 {
			t.Fatalf("Orphan/expired %s %s retained: %v", namespace, key, err)
		}
	}
	for namespace, key := range map[string]string{"app-card": "card", "widget-snapshot:": keys["card"]} {
		entries, err := app.database.GetCache(t.Context(), namespace, []string{key}, true)
		if err != nil || len(entries) != 1 {
			t.Fatalf("Offline snapshot %s was removed: %v", namespace, err)
		}
	}
	saved, err := app.widgets.execute(t.Context(), "example", []string{"card"}, Object{}, true, "manual")
	if err != nil || saved == nil || !strings.Contains(string(raw(saved)), "First") {
		t.Fatalf("Expired offline Widget snapshot cannot be read: %v %s", err, raw(saved))
	}
}

func TestWidgetSuccessfulExecutionDropsRemovedDependencies(t *testing.T) {
	app, directory := widgetTestServer(t, Object{"title": "Example", "on": Object{"manual": Object{}}, "data": Object{"run": "data.mjs"}})
	resources, err := filepath.Abs("../../dist")
	if err != nil {
		t.Fatal(err)
	}
	app.Config.Resources = resources
	app.engine = script.New(resources)
	t.Cleanup(app.engine.Close)
	module, helper := filepath.Join(directory, "data.mjs"), filepath.Join(directory, "helper.mjs")
	for path, body := range map[string]string{
		helper: `export const title="First"`,
		module: `import {title} from "./helper.mjs"; export default ()=>({feed:{items:[{title}]}})`,
	} {
		if err := os.WriteFile(path, []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := app.widgets.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	if _, err := app.widgets.execute(t.Context(), "example", nil, Object{}, false, "manual"); err != nil {
		t.Fatal(err)
	}
	resolvedHelper, _ := filepath.EvalSymlinks(helper)
	if app.widgets.dependencies[directory][resolvedHelper] == "" {
		t.Fatal("Initial import was not tracked")
	}
	if err := os.WriteFile(module, []byte(`export default ()=>({feed:{items:[{title:"Second"}]}})`), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(helper); err != nil {
		t.Fatal(err)
	}
	if _, err := app.widgets.execute(t.Context(), "example", nil, Object{}, false, "manual"); err != nil {
		t.Fatal(err)
	}
	if _, ok := app.widgets.dependencies[directory][resolvedHelper]; ok {
		t.Fatal("Successful Widget retained a removed import")
	}
	saved, err := app.widgets.execute(t.Context(), "example", nil, Object{}, true, "manual")
	if err != nil || !strings.Contains(string(raw(saved)), "Second") {
		t.Fatalf("Updated Widget result was not saved: %v %s", err, raw(saved))
	}
}

func TestCacheMaintenanceRetainsWidgetSnapshotWhileDefinitionIsInvalid(t *testing.T) {
	app, directory := widgetTestServer(t, dataWidget(Object{"manual": Object{}}))
	if _, err := app.widgets.execute(t.Context(), "example", nil, Object{}, false, "manual"); err != nil {
		t.Fatal(err)
	}
	// Test definition changes independently of the same-pass publication guard.
	if _, err := app.database.cache.Exec("UPDATE cache_entries SET created_at=? WHERE namespace='widget-snapshot:'", now()-1000); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(directory, "widget.json"), []byte("{"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := app.widgets.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err := app.maintainCache(t.Context()); err != nil {
		t.Fatal(err)
	}
	var count int
	if err := app.database.cache.QueryRow("SELECT count(*) FROM cache_entries WHERE namespace='widget-snapshot:'").Scan(&count); err != nil || count != 3 {
		t.Fatalf("Invalid definition discarded the complete offline snapshot: %d %v", count, err)
	}
	if err := os.RemoveAll(directory); err != nil {
		t.Fatal(err)
	}
	if err := app.widgets.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err := app.maintainCache(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err := app.database.cache.QueryRow("SELECT count(*) FROM cache_entries WHERE namespace='widget-snapshot:'").Scan(&count); err != nil || count != 0 {
		t.Fatalf("Deleted Widget retained its snapshots: %d %v", count, err)
	}
}

func TestWidgetTracksConditionalImportsAcrossInputs(t *testing.T) {
	manifest := Object{"title": "Example", "on": Object{"manual": Object{}}, "params": Object{"mode": Object{"type": "text", "title": "Mode", "default": "a"}}, "data": Object{"run": "data.mjs"}}
	app, directory := widgetTestServer(t, manifest)
	resources, err := filepath.Abs("../../dist")
	if err != nil {
		t.Fatal(err)
	}
	app.engine = script.New(resources)
	t.Cleanup(app.engine.Close)
	for path, body := range map[string]string{
		"data.mjs": `export default async ({params})=>{const {title}=await import(params.mode==="a"?"./a.mjs":"./b.mjs");return {feed:{items:[{title}]}}}`,
		"a.mjs":    `export const title="A"`,
		"b.mjs":    `export const title="B"`,
	} {
		if err := os.WriteFile(filepath.Join(directory, path), []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := app.widgets.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	for _, mode := range []string{"a", "b"} {
		if _, err := app.widgets.execute(t.Context(), "example", nil, Object{"mode": mode}, false, "manual"); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"a.mjs", "b.mjs"} {
		path, _ := filepath.EvalSymlinks(filepath.Join(directory, name))
		if app.widgets.dependencies[directory][path] == "" {
			t.Fatalf("Conditional Widget input lost %s", name)
		}
	}
	if err := os.WriteFile(filepath.Join(directory, "a.mjs"), []byte(`export const title="Updated A"`), 0600); err != nil {
		t.Fatal(err)
	}
	if err := app.widgets.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	result, err := app.widgets.execute(t.Context(), "example", nil, Object{"mode": "a"}, false, "manual")
	if err != nil || !strings.Contains(string(raw(result)), "Updated A") {
		t.Fatalf("Conditional Widget reused stale output: %v %s", err, raw(result))
	}
}

func TestCacheMaintenanceRequiresRecordedSDKScope(t *testing.T) {
	for _, recorded := range []bool{true, false} {
		t.Run(map[bool]string{true: "current-scope", false: "obsolete-unrecorded-scope"}[recorded], func(t *testing.T) {
			app, _ := widgetTestServer(t, dataWidget(Object{"manual": Object{}}))
			app.workspace.state.Data.LiveCards["card"] = Card{FeedID: "example:feed", HistoryScopeID: "scope"}
			if _, err := app.widgets.execute(t.Context(), "example", []string{"card"}, Object{}, false, "manual"); err != nil {
				t.Fatal(err)
			}
			if !recorded {
				if _, err := app.database.cache.Exec("DELETE FROM cache_entries WHERE namespace='widget-snapshot:' AND key LIKE '%:scope'"); err != nil {
					t.Fatal(err)
				}
			}
			if _, err := app.database.cache.Exec("UPDATE cache_entries SET created_at=?", now()-1000); err != nil {
				t.Fatal(err)
			}
			if err := app.maintainCache(t.Context()); err != nil {
				t.Fatal(err)
			}
			snapshot, err := app.widgets.execute(t.Context(), "example", []string{"card"}, Object{}, true, "manual")
			if err != nil || (snapshot != nil) != recorded {
				t.Fatalf("snapshot retained=%v, want %v: %v", snapshot != nil, recorded, err)
			}
		})
	}
}

func TestCacheMaintenanceRetainsNewManifestBeforeCatalogRefresh(t *testing.T) {
	app, directory := widgetTestServer(t, dataWidget(Object{"manual": Object{}}))
	manifest := dataWidget(Object{"manual": Object{}})
	manifest["params"] = Object{"mode": Object{"type": "text", "title": "Mode", "default": "updated"}}
	if err := writePrivate(filepath.Join(directory, "widget.json"), manifest); err != nil {
		t.Fatal(err)
	}
	if _, err := app.widgets.execute(t.Context(), "example", nil, Object{}, false, "manual"); err != nil {
		t.Fatal(err)
	}
	if _, err := app.database.cache.Exec("UPDATE cache_entries SET created_at=?", now()-1000); err != nil {
		t.Fatal(err)
	}
	if err := app.maintainCache(t.Context()); err != nil {
		t.Fatal(err)
	}
	snapshot, err := app.widgets.execute(t.Context(), "example", nil, Object{}, true, "manual")
	if err != nil || snapshot == nil {
		t.Fatal("Fresh manifest output was removed before the catalog observed it", err)
	}
}

func TestCacheMaintenanceDefersSnapshotsPublishedDuringPass(t *testing.T) {
	app := builtinRSSTestServer(t)
	if err := app.database.PutCache(t.Context(), "app-card", map[string]json.RawMessage{"orphan": raw(Object{"saved": true})}, 0, now()+1000); err != nil {
		t.Fatal(err)
	}
	if err := app.maintainCache(t.Context()); err != nil {
		t.Fatal(err)
	}
	entries, err := app.database.GetCache(t.Context(), "app-card", []string{"orphan"}, true)
	if err != nil || len(entries) != 1 {
		t.Fatal("Concurrent snapshot was removed by an older maintenance view", err)
	}
	if _, err := app.database.cache.Exec("UPDATE cache_entries SET created_at=?", now()-1000); err != nil {
		t.Fatal(err)
	}
	if err := app.maintainCache(t.Context()); err != nil {
		t.Fatal(err)
	}
	entries, err = app.database.GetCache(t.Context(), "app-card", []string{"orphan"}, true)
	if err != nil || len(entries) != 0 {
		t.Fatal("Deferred orphan was never reclaimed", err)
	}
}
