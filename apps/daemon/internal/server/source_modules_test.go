package server

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"newsnext/server/internal/script"
)

func TestSourceManifestCatalogDoesNotEvaluateModulesAndTracksChanges(t *testing.T) {
	cat := testCatalog(t)
	directory := filepath.Join(cat.config.Sources, "example")
	if err := os.MkdirAll(directory, 0700); err != nil {
		t.Fatal(err)
	}
	manifest := `{"title":"Example","color":"blue","snippets":{"_":{"baseUrl":"https://example.test/"},"custom":{"loader":{"type":"custom","load":"./loaders.ts#loadItems"}}},"feeds":[{"use":["custom"],"id":"latest","params":{"owner":{"default":"Alice","title":"Owner","type":"text"}}}]}`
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
	if source.Dependencies[source.Modules["./loaders.ts"]] != fileHash(module) {
		t.Fatal("referenced module was not tracked")
	}
	if _, _, err := ValidateSources(context.Background(), cat.config.Sources, cat.config.Resources); err != nil {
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
	output, err := cat.engine.Run(context.Background(), "load", Object{"sourceId": "example", "source": source.Definition, "modules": source.Modules, "feedKey": "latest", "params": Object{"owner": "Alice"}}, source.Directory, script.Host{}, nil)
	if err != nil {
		t.Fatal(err)
	}
	resolvedHelper, err := filepath.EvalSymlinks(helper)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw(output.Collected)), "Hello Alice") || output.Dependencies[resolvedHelper] == "" {
		t.Fatal("callback or transitive dependency missing", string(raw(output.Collected)), output.Dependencies)
	}
	if !cat.RecordDependencies(source.ID, source.Revision, output.Dependencies) {
		t.Fatal("execution dependencies were not recorded")
	}
	service := &Server{Config: cat.config, engine: cat.engine, catalog: cat, workspace: &Workspace{}, browsers: &browsers{}, httpClient: &http.Client{Transport: http.DefaultTransport}}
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
		definition, _ := json.Marshal(Object{"feeds": []any{Object{"id": "feed", "loader": Object{"load": module + "#load"}}}})
		if _, err := sourceModules(definition, root); err == nil {
			t.Fatalf("accepted invalid module %q", module)
		}
	}
}
