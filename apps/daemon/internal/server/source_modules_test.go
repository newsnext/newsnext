package server

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"newsnext/server/internal/script"
)

func TestSourceManifestCatalogDoesNotEvaluateModulesAndTracksChanges(t *testing.T) {
	cat := testCatalog(t)
	directory := filepath.Join(cat.config.Sources, "example")
	if err := os.MkdirAll(directory, 0700); err != nil {
		t.Fatal(err)
	}
	manifest := `{"title":"Example","color":"blue","baseUrl":"https://example.test/","snippets":{"custom":{"loader":{"type":"custom","load":"./loaders.ts#loadItems"}}},"feeds":[{"use":["custom"],"id":"latest","name":"Latest posts","network":[],"params":{"owner":{"default":"Alice","title":"Owner","type":"text"}}}]}`
	path := filepath.Join(directory, "source.json")
	module := filepath.Join(directory, "loaders.ts")
	if err := os.WriteFile(path, []byte(manifest), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(module, []byte(`throw new Error("Catalog must not evaluate author code")`), 0600); err != nil {
		t.Fatal(err)
	}
	if err := cat.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	source, err := cat.Resolve(context.Background(), "example")
	if err != nil || source == nil || source.Feeds["example:latest"] == nil {
		t.Fatal("manifest did not resolve", err)
	}
	if source.Feeds["example:latest"].descriptor["name"] != "Latest posts" {
		t.Fatal("catalog lost the Feed definition name")
	}
	if source.Dependencies[source.Modules["./loaders.ts"]] != fileHash(module) {
		t.Fatal("referenced module was not tracked")
	}
	if _, _, err := ValidateSources(context.Background(), cat.config.Sources); err != nil {
		t.Fatal("validation executed author code", err)
	}
	before := source.Revision
	code := `import {title} from "./shared.js"; export function loadItems(params: {owner:string}) { return {items:[{title:title+params.owner,url:"/post"}]}; }`
	helper := filepath.Join(directory, "shared.js")
	if err := os.WriteFile(helper, []byte(`export const title="Hello "`), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(module, []byte(code), 0600); err != nil {
		t.Fatal(err)
	}
	source, err = cat.Resolve(context.Background(), "example")
	if err != nil || source == nil || source.Revision == before {
		t.Fatal("module change did not invalidate Source", err)
	}
	engine := testSourceEngine(t, cat)
	output, err := source.Feeds["example:latest"].run(t.Context(), engine, source, Object{"owner": "Alice"}, nil, script.Host{}, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	resolvedHelper, err := filepath.EvalSymlinks(helper)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw(output.Data)), "Hello Alice") || output.Dependencies[resolvedHelper] == "" {
		t.Fatal("callback or transitive dependency missing", string(raw(output.Data)), output.Dependencies)
	}
	if changed, _ := cat.RecordDependencies(source.ID, source.Revision, "latest", "input", output.Dependencies); !changed {
		t.Fatal("execution dependencies were not recorded")
	}
	service := &Server{Config: cat.config, engine: engine, catalog: cat, workspace: &Workspace{}, browsers: &browsers{}, httpClient: &http.Client{Transport: http.DefaultTransport}}
	value, err := service.developerRun(context.Background(), Object{"feedId": "example:latest"})
	if err != nil || !strings.Contains(string(raw(value)), "Hello Alice") {
		t.Fatal("registered manifest callback did not execute through the server", err, string(raw(value)))
	}
	if err := os.WriteFile(helper, []byte(`export const title="Updated "`), 0600); err != nil {
		t.Fatal(err)
	}
	updated, err := cat.Resolve(context.Background(), "example")
	if err != nil || updated == nil || updated.Revision == source.Revision {
		t.Fatal("helper change did not invalidate Source", err)
	}
}

func TestPackageDiscoveryExcludesNodeModules(t *testing.T) {
	cat := testCatalog(t)
	root := cat.config.Sources
	installed := filepath.Join(root, "node_modules", "source.json")
	if err := writePrivateBytes(installed, []byte(`{"title":"Example","color":"blue","feeds":[{"id":"feed","network":[],"loader":{"type":"custom","load":"./items.js#load"}}]}`)); err != nil {
		t.Fatal(err)
	}
	if len(directories(root)) != 0 || len(cat.scanSources(t.Context())) != 0 {
		t.Fatal("discovered node_modules as a Plugin, Widget or Source")
	}
	if n, _, err := ValidateSources(t.Context(), root); err != nil || n != 0 {
		t.Fatal(n, err)
	}
	if _, err := safeFile(root, "node_modules/source.json"); err == nil {
		t.Fatal("allowed a file in node_modules")
	}
	if err := os.Symlink(installed, filepath.Join(root, "source.json")); err != nil {
		t.Skip(err)
	}
	if _, err := readSourceManifest(filepath.Join(root, "source.json")); err == nil || !strings.Contains(err.Error(), "node_modules") {
		t.Fatal("allowed a manifest link into node_modules", err)
	}
}

func TestSourceModulesRejectMissingFilesAndEscapingSymlinks(t *testing.T) {
	root := t.TempDir()
	outside := filepath.Join(t.TempDir(), "outside.js")
	if err := os.WriteFile(outside, []byte(`export function load(){}`), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(root, "escape.js")); err != nil {
		t.Skip(err)
	}
	for _, module := range []string{"../outside.js", "/absolute.js", "./missing.js", "./escape.js"} {
		definition := Object{"feeds": []any{Object{"id": "feed", "network": []any{}, "loader": Object{"load": module + "#load"}}}}
		if _, err := sourceModules(definition, root); err == nil {
			t.Fatalf("accepted invalid module %q", module)
		}
	}
}

func TestSourceReplacesRemovedFeedDependencies(t *testing.T) {
	cat := testCatalog(t)
	directory := filepath.Join(cat.config.Sources, "example")
	if err := os.MkdirAll(directory, 0700); err != nil {
		t.Fatal(err)
	}
	manifest := `{"title":"Example","color":"blue","baseUrl":"https://example.test/","feeds":[{"id":"latest","network":[],"loader":{"type":"custom","load":"./loaders.js#loadItems"}}]}`
	module, helper := filepath.Join(directory, "loaders.js"), filepath.Join(directory, "helper.js")
	for path, body := range map[string]string{
		filepath.Join(directory, "source.json"): manifest,
		helper:                                  `export const title="First"`,
		module:                                  `import {title} from "./helper.js"; export function loadItems(){return {items:[{title,url:"https://example.test/post"}]}}`,
	} {
		if err := os.WriteFile(path, []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := cat.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	service := &Server{Config: cat.config, engine: testSourceEngine(t, cat), catalog: cat, workspace: &Workspace{}, browsers: &browsers{}, httpClient: &http.Client{Transport: http.DefaultTransport}}
	if _, err := service.developerRun(t.Context(), Object{"feedId": "example:latest"}); err != nil {
		t.Fatal(err)
	}
	resolvedHelper, _ := filepath.EvalSymlinks(helper)
	if cat.Source("example").Dependencies[resolvedHelper] == "" {
		t.Fatal("Initial helper dependency was not recorded")
	}
	if err := os.WriteFile(module, []byte(`export function loadItems(){return {items:[{title:"Second",url:"https://example.test/post"}]}}`), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(helper); err != nil {
		t.Fatal(err)
	}
	if _, err := service.developerRun(t.Context(), Object{"feedId": "example:latest"}); err != nil {
		t.Fatal(err)
	}
	current := cat.Source("example")
	if _, ok := current.Dependencies[resolvedHelper]; ok {
		t.Fatal("Successful execution retained a removed import")
	}
	again, err := cat.Resolve(t.Context(), "example")
	if err != nil || again != current {
		t.Fatal("Unchanged Source was resolved again", err)
	}
}

func TestSourceDependencyGraphsPreserveOtherFeedsAndBranches(t *testing.T) {
	cat := &catalog{sources: map[string]*Source{"example": {ID: "example", Revision: "revision", baseDependencies: map[string]string{"manifest": "base"}, Dependencies: map[string]string{"manifest": "base"}}}}
	cat.RecordDependencies("example", "revision", "first", "input", map[string]string{"old": "first"})
	cat.RecordDependencies("example", "revision", "second", "input", map[string]string{"other": "second"})
	cat.RecordDependencies("example", "revision", "first", "input", map[string]string{"new": "replacement"})
	dependencies := cat.Source("example").Dependencies
	if dependencies["manifest"] != "base" || dependencies["other"] != "second" || dependencies["new"] != "replacement" {
		t.Fatal("Replacement lost another Feed's dependencies", dependencies)
	}
	if dependencies["old"] != "first" {
		t.Fatal("Another dynamic branch in the same code generation was lost")
	}
}

func TestSourceDependencyRecordingDuringRefresh(t *testing.T) {
	cat := testCatalog(t)
	path := filepath.Join(cat.config.Sources, "example.json")
	definition := `{"title":"Example","color":"blue","feeds":[{"id":"first","network":[],"loader":{"type":"rss","url":"https://example.test/rss"}},{"id":"second","network":[],"loader":{"type":"rss","url":"https://example.test/rss"}}]}`
	if err := os.WriteFile(path, []byte(definition), 0600); err != nil {
		t.Fatal(err)
	}
	if err := cat.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	source, err := cat.Resolve(t.Context(), "example")
	if err != nil || source == nil {
		t.Fatal(err)
	}
	var workers sync.WaitGroup
	for _, key := range []string{"first", "second"} {
		dependency := filepath.Join(cat.config.Sources, key+".js")
		if err := os.WriteFile(dependency, []byte(key), 0600); err != nil {
			t.Fatal(err)
		}
		workers.Go(func() {
			for range 20 {
				cat.RecordDependencies("example", source.Revision, key, "input", map[string]string{dependency: fileHash(dependency)})
			}
		})
	}
	for range 20 {
		if err := cat.Refresh(t.Context()); err != nil {
			t.Fatal(err)
		}
	}
	workers.Wait()
	current := cat.Source("example")
	for _, key := range []string{"first", "second"} {
		dependency := filepath.Join(cat.config.Sources, key+".js")
		if current.Dependencies[dependency] != fileHash(dependency) {
			t.Fatalf("Refresh lost Feed %s's recorded dependency", key)
		}
	}
}

func TestSourceTracksConditionalImportsAcrossInputs(t *testing.T) {
	cat := testCatalog(t)
	directory := filepath.Join(cat.config.Sources, "example")
	if err := os.MkdirAll(directory, 0700); err != nil {
		t.Fatal(err)
	}
	for path, body := range map[string]string{
		"source.json": `{"title":"Example","color":"blue","baseUrl":"https://example.test/","feeds":[{"id":"latest","network":[],"params":{"mode":{"type":"text","title":"Mode","default":"a"}},"loader":{"type":"custom","load":"./loaders.js#loadItems"}}]}`,
		"loaders.js":  `export async function loadItems(params){const {title}=await import(params.mode==="a"?"./a.js":"./b.js"); return {items:[{title,url:"https://example.test/post"}]}}`,
		"a.js":        `export const title="A"`,
		"b.js":        `export const title="B"`,
	} {
		if err := os.WriteFile(filepath.Join(directory, path), []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := cat.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	service := builtinRSSTestServer(t)
	service.Config, service.catalog, service.engine, service.browsers = cat.config, cat, testSourceEngine(t, cat), &browsers{}
	service.httpClient = &http.Client{Transport: http.DefaultTransport}
	for _, mode := range []string{"a", "b"} {
		if _, err := service.loadFeed(t.Context(), "example:latest", Object{"mode": mode}, "", nil); err != nil {
			t.Fatal(err)
		}
	}
	before := cat.Source("example")
	for _, name := range []string{"a.js", "b.js"} {
		path, _ := filepath.EvalSymlinks(filepath.Join(directory, name))
		if before.Dependencies[path] == "" {
			t.Fatalf("Conditional input lost %s", name)
		}
	}
	if err := os.WriteFile(filepath.Join(directory, "a.js"), []byte(`export const title="Updated A"`), 0600); err != nil {
		t.Fatal(err)
	}
	load, err := service.loadFeed(t.Context(), "example:latest", Object{"mode": "a"}, "", nil)
	if err != nil || !strings.Contains(string(raw(load)), "Updated A") || cat.Source("example").Revision == before.Revision {
		t.Fatalf("Conditional dependency change reused stale content: %v %s", err, raw(load))
	}
}

func TestSourceRecoversRestoredCallbackAfterFailedRefresh(t *testing.T) {
	cat := testCatalog(t)
	directory := filepath.Join(cat.config.Sources, "example")
	if err := os.MkdirAll(directory, 0700); err != nil {
		t.Fatal(err)
	}
	manifest := `{"title":"Example","color":"blue","feeds":[{"id":"latest","network":[],"loader":{"type":"custom","load":"./loaders.js#loadItems"}}]}`
	module := filepath.Join(directory, "loaders.js")
	if err := os.WriteFile(filepath.Join(directory, "source.json"), []byte(manifest), 0600); err != nil {
		t.Fatal(err)
	}
	code := []byte(`export function loadItems(){return {items:[]}}`)
	if err := os.WriteFile(module, code, 0600); err != nil {
		t.Fatal(err)
	}
	if err := cat.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	if source, err := cat.Resolve(t.Context(), "example"); err != nil || source == nil {
		t.Fatal("Initial Source is unavailable", err)
	}
	if err := os.Remove(module); err != nil {
		t.Fatal(err)
	}
	if err := cat.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	if source, err := cat.Resolve(t.Context(), "example"); err != nil || source != nil {
		t.Fatal("Missing callback was not rejected", err)
	}
	if err := os.WriteFile(module, code, 0600); err != nil {
		t.Fatal(err)
	}
	if err := cat.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	if source, err := cat.Resolve(t.Context(), "example"); err != nil || source == nil || source.Feeds["example:latest"] == nil {
		t.Fatal("Restored callback did not recover", err)
	}
	cold := filepath.Join(cat.config.Sources, "cold")
	if err := os.MkdirAll(cold, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(cold, "source.json"), []byte(manifest), 0600); err != nil {
		t.Fatal(err)
	}
	if err := cat.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	if source, err := cat.Resolve(t.Context(), "cold"); err != nil || source != nil {
		t.Fatal("Initial missing callback was not rejected", err)
	}
	if err := os.WriteFile(filepath.Join(cold, "loaders.js"), code, 0600); err != nil {
		t.Fatal(err)
	}
	if err := cat.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	if source, err := cat.Resolve(t.Context(), "cold"); err != nil || source == nil || source.Feeds["cold:latest"] == nil {
		t.Fatal("First callback creation did not recover without a manifest edit", err)
	}
}

func TestSourceModuleSymlinkRetarget(t *testing.T) {
	cat := testCatalog(t)
	dir := filepath.Join(cat.config.Sources, "example")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	for name, body := range map[string]string{
		"source.json": `{"title":"Example","color":"blue","feeds":[{"id":"latest","network":[],"loader":{"type":"custom","load":"./alias.js#loadItems"}}]}`,
		"first.js":    "export function loadItems(){}",
		"second.js":   "export function loadItems(){}",
	} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	link := filepath.Join(dir, "alias.js")
	if err := os.Symlink("first.js", link); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	if err := cat.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	var revision string
	for _, target := range []string{"first.js", "second.js"} {
		if revision != "" {
			if err := os.Remove(link); err != nil {
				t.Fatal(err)
			}
			if err := os.Symlink(target, link); err != nil {
				t.Fatal(err)
			}
		}
		source, err := cat.Resolve(t.Context(), "example")
		if err != nil || source == nil || source.Revision == revision || filepath.Base(source.Modules["./alias.js"]) != target {
			t.Fatalf("did not resolve module to %s: %v", target, err)
		}
		revision = source.Revision
	}
}
