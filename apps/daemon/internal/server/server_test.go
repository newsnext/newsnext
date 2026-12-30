package server

import (
	"context"
	"database/sql"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
	"newsnext/server/internal/script"
)

func Start(options Options) (*Server, error) { return StartContext(context.Background(), options) }

func TestContracts(t *testing.T) {
	if err := initializeContracts(); err != nil {
		t.Fatal(err)
	}
	if err := validate("board.create.input", Object{"name": "Test", "typo": true}); err == nil {
		t.Fatal("Unknown input field accepted")
	}
}

func TestContractTupleDialect(t *testing.T) {
	items := []any{Object{"type": "string"}}
	if _, err := compileContract("tuple", Object{"type": "array", "items": items}); err == nil {
		t.Fatal("accepted an array-valued items keyword under Draft 2020-12")
	}
	schema, err := compileContract("tuple", Object{"type": "array", "prefixItems": items, "items": false})
	if err != nil {
		t.Fatal(err)
	}
	if schema.Validate([]any{"ok"}) != nil || schema.Validate([]any{"ok", "extra"}) == nil {
		t.Fatal("expected prefixItems and items to constrain the tuple")
	}
}

func TestSharedActionContracts(t *testing.T) {
	if err := initializeContracts(); err != nil {
		t.Fatal(err)
	}
	snapshot := schemas["liveCard.readSnapshot.output"].Ref
	if item := schemas["feed.loaderItem"]; item == nil || schemas["developer.runFeed.output"].Properties["data"].Items2020.Ref != item {
		t.Fatal("Feed loaders and Action outputs must reuse the same compiled item")
	}
	if snapshot == nil || schemas["liveCard.load.output"].Ref != snapshot || schemas["event.liveCard.changed"].Properties["state"].Ref != snapshot {
		t.Fatal("LiveCard Actions and events must reuse the same compiled snapshot")
	}
	for _, name := range []string{"feed.get", "source.list", "liveCard.readSnapshot"} {
		action := builtinAction(name)
		if _, err := compileContract(name+".standalone", action.Output); err != nil {
			t.Fatalf("discovered %s schema needs the daemon registry: %v", name, err)
		}
	}
	if _, err := compileContract("plugin.output", Object{"$ref": sharedSchemaURN + "#/$defs/newsItem"}); err == nil {
		t.Fatal("Plugin resolved a private built-in schema")
	}
}

func TestHistoryRetentionAndLease(t *testing.T) {
	if err := initializeContracts(); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "newsnext.history.db")
	db, err := openDatabase(path, false, true)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if other, err := openDatabase(path, false, false); err == nil {
		other.Close()
		t.Fatal("Second writer acquired the lease")
	}
	load := Load{Params: Object{}, FetchedAt: 1000, Result: FeedResult{Feed: Object{"id": "example:feed", "version": 1, "metadata": Object{"type": "ranking"}}, Items: []json.RawMessage{raw(Object{"url": "https://example.test/1", "title": "First", "stats": Object{"score": 1}})}}}
	if ok, err := db.Retain("scope", load); err != nil || !ok {
		t.Fatalf("retain: %v %v", ok, err)
	}
	if ok, err := db.Retain("scope", load); err != nil || ok {
		t.Fatalf("duplicate: %v %v", ok, err)
	}
	page, err := (&Server{database: db}).queryHistory(t.Context(), Object{"type": "datasets"})
	if err != nil {
		t.Fatal(err)
	}
	datasets := page["datasets"].([]Dataset)
	if len(datasets) != 1 || datasets[0].ObservationCount != 1 {
		t.Fatalf("datasets: %#v", datasets)
	}
	observation, err := db.observation(t.Context(), &datasets[0], 1000, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(array(object(observation["observation"])["items"])) != 1 {
		t.Fatal("Snapshot items missing")
	}
}

func TestSQLitePoolsRetainConnections(t *testing.T) {
	db, err := openDatabase(filepath.Join(t.TempDir(), "newsnext.history.db"), false, true)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	for name, pool := range map[string]*sql.DB{"history": db.history, "cache": db.cache} {
		t.Run(name, func(t *testing.T) {
			connections := make([]*sql.Conn, 0, historyCacheConnections)
			for range historyCacheConnections {
				conn, err := pool.Conn(t.Context())
				if err != nil {
					t.Fatal(err)
				}
				connections = append(connections, conn)
				t.Cleanup(func() { _ = conn.Close() })

				var journal string
				if err := conn.QueryRowContext(t.Context(), "PRAGMA journal_mode").Scan(&journal); err != nil || journal != "wal" {
					t.Fatalf("journal_mode = %q, error = %v", journal, err)
				}
				var synchronous int
				if err := conn.QueryRowContext(t.Context(), "PRAGMA synchronous").Scan(&synchronous); err != nil || synchronous != 2 {
					t.Fatalf("synchronous = %d, want FULL (2), error = %v", synchronous, err)
				}
			}
			for _, conn := range connections {
				if err := conn.Close(); err != nil {
					t.Fatal(err)
				}
			}
			if stats := pool.Stats(); stats.Idle != historyCacheConnections || stats.MaxIdleClosed != 0 {
				t.Fatalf("expected %d idle connections without churn, got %+v", historyCacheConnections, stats)
			}
		})
	}
}

func TestPutCacheUpsertsSingleEntriesAndRollsBackBatch(t *testing.T) {
	db, err := openDatabase(filepath.Join(t.TempDir(), "newsnext.history.db"), false, true)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	ctx := t.Context()

	for _, value := range []string{`"initial"`, `"updated"`} {
		if err := db.PutCache(ctx, "single", map[string]json.RawMessage{"key": json.RawMessage(value)}, 200, 100); err != nil {
			t.Fatal(err)
		}
	}
	entries, err := db.GetCache(ctx, "single", []string{"key"}, true)
	if err != nil {
		t.Fatal(err)
	}
	entry := entries["key"]
	if string(entry.Value) != `"updated"` || entry.CreatedAt != 100 || entry.ExpiresAt == nil || *entry.ExpiresAt != 300 {
		t.Fatalf("unexpected cache entry: %+v", entry)
	}

	if _, err := db.cache.ExecContext(ctx, `CREATE TRIGGER reject_second_batch_entry BEFORE INSERT ON cache_entries
		WHEN NEW.namespace='batch' AND EXISTS (SELECT 1 FROM cache_entries WHERE namespace='batch')
		BEGIN SELECT RAISE(ABORT, 'second entry rejected'); END`); err != nil {
		t.Fatal(err)
	}
	err = db.PutCache(ctx, "batch", map[string]json.RawMessage{"one": raw(1), "two": raw(2)}, 0)
	if err == nil || !strings.Contains(err.Error(), "second entry rejected") {
		t.Fatalf("expected the second entry to fail, got %v", err)
	}
	entries, err = db.GetCache(ctx, "batch", []string{"one", "two"}, true)
	if err != nil || len(entries) != 0 {
		t.Fatalf("failed batch left entries: %v, error: %v", entries, err)
	}
}

func TestMoejsSDK(t *testing.T) {
	directory, err := filepath.Abs("../../dist")
	if err != nil {
		t.Fatal(err)
	}
	engine := script.New(directory)
	defer engine.Close()
	output, err := engine.Run(context.Background(), "evaluate", Object{"script": "const status = await client.status(); return { ready: status.ready };"}, t.TempDir(), script.Host{SDK: func(_ context.Context, request Object, yield func(any) error) error {
		if request["method"] != "status" {
			return fmt.Errorf("Unexpected SDK request %v", request["method"])
		}
		return yield(Object{"ready": true})
	}})
	if err != nil {
		t.Fatal(err)
	}
	var result Object
	if json.Unmarshal(output.Value, &result) != nil || object(result["result"])["ready"] != true {
		t.Fatalf("SDK result: %s", output.Value)
	}
}

func TestNativeServer(t *testing.T) {
	t.Setenv("NEWSNEXT_WEB_PORT", "0")
	t.Setenv("NEWSNEXT_WEB_HOST", "127.0.0.1")
	root := t.TempDir()
	resources, _ := filepath.Abs("../../dist")
	sources := filepath.Join(root, "sources")
	if err := os.MkdirAll(sources, 0700); err != nil {
		t.Fatal(err)
	}
	directory := filepath.Join(sources, "local")
	if err := os.MkdirAll(directory, 0700); err != nil {
		t.Fatal(err)
	}
	if err := writePrivate(filepath.Join(directory, "source.json"), Object{"title": "Local", "color": "slate", "baseUrl": "https://example.test/", "feeds": []any{Object{"id": "feed",
		"network":  []any{},
		"params":   Object{"page": Object{"type": "number", "title": "Page", "default": 1}},
		"metadata": Object{"title": []string{"Page {{ feed.params.page }}"}},
		"loader":   Object{"type": "custom", "load": "./loaders.js#loadFeed"},
	}}}); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(directory, "loaders.js"), []byte(`export async function loadFeed(){return {items:[{url:"https://example.test/1",title:"Hello"}]}}`), 0600); err != nil {
		t.Fatal(err)
	}
	service, err := Start(Options{Root: root, Resources: resources, Create: true})
	if err != nil {
		t.Fatal(err)
	}
	authorizeTestDesktop(service, "test-desktop-session")
	defer service.Close(context.Background())
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	status, err := Call(ctx, service.Config.Endpoint, "status", Object{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := Call(ctx, service.Config.Endpoint, "sdk.request", Object{"version": 1, "method": "status"}); err == nil {
		t.Fatal("Unexpected SDK forwarding over local IPC")
	}
	if number(object(status)["sourceCount"]) != 1 {
		t.Fatalf("Source not discovered: %s; logs: %s", raw(status), raw(service.logs.list(50)))
	}
	boards, err := service.Action(ctx, "board.list", Object{})
	if err != nil {
		t.Fatal(err)
	}
	boardID := text(object(array(boards)[0])["id"])
	if boardID == "" {
		boardID = text(object(array(boards)[0])["boardId"])
	}
	created, err := service.Action(ctx, "liveCard.create", Object{"boardId": boardID, "feedId": "local:feed", "patch": Object{"params": Object{"page": "02"}}})
	if err != nil {
		t.Fatal(err)
	}
	cardID := text(object(created)["cardId"])
	read := func(name string) *liveCardReadResult {
		t.Helper()
		value, err := service.Action(ctx, name, Object{"cardId": cardID})
		if err != nil {
			t.Fatal(err)
		}
		if err := validate(name+".output", jsonValue(value)); err != nil {
			t.Fatalf("%s returned an invalid snapshot: %v", name, err)
		}
		return value.(*liveCardReadResult)
	}
	empty := read("liveCard.readSnapshot")
	if empty.Content != nil || feedText(empty.Metadata["title"]) != "Page 2" {
		t.Fatalf("Read resolved metadata without loading the Feed: %s", raw(empty))
	}
	loaded := read("liveCard.load")
	if loaded.Content == nil {
		t.Fatalf("Missing snapshot: %s", raw(loaded))
	}
	if loaded.InputKey != canonical([]any{Object{"feedId": "local:feed", "params": Object{"page": "02"}}}) {
		t.Fatalf("Load result did not identify the stored request: %s", raw(loaded))
	}
	if _, err := service.Action(ctx, "liveCard.configure", Object{"cardId": cardID, "patch": Object{"params": Object{"page": "2"}}}); err != nil {
		t.Fatal(err)
	}
	saved := read("liveCard.readSnapshot")
	if saved.InputKey != canonical([]any{Object{"feedId": "local:feed", "params": Object{"page": "2"}}}) {
		t.Fatalf("Snapshot read did not identify the current request: %s", raw(saved))
	}
	if saved.Content == nil || number(saved.Content.Params["page"]) != 2 || feedText(saved.Metadata["title"]) != "Page 2" {
		t.Fatalf("Equivalent raw params did not retain the normalized snapshot: %s", raw(saved))
	}
	output, err := service.Call(ctx, "javascript.eval", Object{"script": "return (await client.actions.board.list()).length"})
	if err != nil {
		t.Fatal(err)
	}
	if object(output)["stdout"] != "1\n" {
		t.Fatalf("SDK: %s", raw(output))
	}
	request, _ := http.NewRequestWithContext(ctx, "POST", service.URL()+"/api/rpc", strings.NewReader(`{"method":"app.state"}`))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-NewsNext-Client", "web")
	request.Header.Set("Origin", "mygo://localhost")
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != 403 {
		t.Fatalf("Desktop token bypass: %d", response.StatusCode)
	}
	request, _ = http.NewRequestWithContext(ctx, "POST", service.URL()+"/api/rpc", strings.NewReader(`{"method":"app.state"}`))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-NewsNext-Client", "web")
	request.Header.Set("Authorization", "Bearer test-desktop-session")
	response, err = http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != 200 {
		t.Fatalf("Desktop request failed: %d", response.StatusCode)
	}
}
