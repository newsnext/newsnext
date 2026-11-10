package server

import (
	"context"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"sync"
	"testing"
)

func readItemsServer(t *testing.T) *Server {
	t.Helper()
	s := transferServer(t)
	db, err := openDatabase(filepath.Join(filepath.Dir(s.workspace.path), "data", "newsnext.history.db"), false, true)
	if err != nil {
		t.Fatal(err)
	}
	s.database = db
	t.Cleanup(func() { db.Close() })
	return s
}

func TestReadItemsAreIndependentAndPersistent(t *testing.T) {
	s := readItemsServer(t)
	ctx := context.Background()
	before := s.workspace.Read()
	files := map[string][]byte{}
	for _, path := range []string{s.workspace.path, s.workspace.configPath(), s.database.path} {
		data, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		files[path] = data
	}
	if s.database.readItems != nil {
		t.Fatal("Main data reads opened read storage")
	}
	channel, cancel := s.Subscribe()
	defer cancel()
	urls := []string{"https://example.com/one", "https://example.com/two", "https://example.com/one"}
	var writes sync.WaitGroup
	for _, address := range urls {
		writes.Go(func() {
			if _, err := s.dispatch(ctx, "app.markItemRead", Object{"url": address}); err != nil {
				t.Error(err)
			}
		})
	}
	writes.Wait()
	for range urls {
		select {
		case event := <-channel:
			if event.Name != "itemsRead" || len(event.Payload.([]string)) != 1 {
				t.Fatalf("Read status published an unrelated event: %+v", event)
			}
		default:
			t.Fatal("Missing committed read event")
		}
	}
	if !reflect.DeepEqual(before, s.workspace.Read()) {
		t.Fatal("Marking read changed Workspace")
	}
	for path, data := range files {
		after, err := os.ReadFile(path)
		if err != nil || !slices.Equal(data, after) {
			t.Fatal("Marking read wrote main data", path, err)
		}
	}
	var count int
	if err := s.database.readItems.QueryRow("SELECT count(*) FROM read_items").Scan(&count); err != nil || count != 2 {
		t.Fatal("Concurrent marks were lost or duplicated", count, err)
	}
	result, err := s.dispatch(ctx, "app.readItems", Object{"urls": []string{urls[0], "https://example.com/unread"}})
	if err != nil || !slices.Equal(result.([]string), []string{urls[0]}) {
		t.Fatal("Read lookup did not stay within requested URLs", result, err)
	}
	exported, err := s.exportData(transferInput("boards", "settings"))
	expected := jsonValue(before.Data)
	expected["settings"] = before.Settings
	if err != nil || !reflect.DeepEqual(object(jsonValue(exported)["data"]), jsonValue(expected)) {
		t.Fatal("Read status affected exported data", err)
	}
	s.database.Close()
	readonly, err := openDatabase(s.database.path, true, false)
	if err != nil {
		t.Fatal(err)
	}
	defer readonly.Close()
	read, err := readonly.queryReadItems(ctx, urls)
	if err != nil || len(read) != 2 {
		t.Fatal("Read state did not survive reopening", read, err)
	}
	if err := readonly.markItemRead(ctx, "https://example.com/readonly"); err == nil {
		t.Fatal("Read-only database accepted a mark")
	}
}

func TestReadItemsValidationAndFailureIsolation(t *testing.T) {
	s := readItemsServer(t)
	ctx := context.Background()
	for _, input := range []Object{
		{}, {"url": 1}, {"url": "https://example.com", "extra": "field"},
		{"url": "javascript:alert(1)"}, {"url": "/relative"},
		{"url": "https://user:password@example.com"}, {"url": " https://example.com"},
	} {
		if _, err := s.dispatch(ctx, "app.markItemRead", input); err == nil {
			t.Fatalf("Accepted invalid read request: %v", input)
		}
	}
	if _, err := s.dispatch(ctx, "app.readItems", Object{"urls": []any{1}}); err == nil {
		t.Fatal("Read lookup accepted a non-string URL")
	}
	if _, err := s.database.queryReadItems(ctx, make([]string, maxReadItemBatch+1)); err == nil {
		t.Fatal("Read lookup accepted an unbounded batch")
	}
	if s.database.readItems != nil {
		t.Fatal("Invalid requests opened read storage")
	}
	if _, err := s.database.queryReadItems(ctx, []string{"https://example.com"}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.database.readItems.Exec("PRAGMA query_only=ON"); err != nil {
		t.Fatal(err)
	}
	channel, cancel := s.Subscribe()
	defer cancel()
	if _, err := s.dispatch(ctx, "app.markItemRead", Object{"url": "https://example.com/failure"}); err == nil {
		t.Fatal("Failed persistence reported a successful mark")
	}
	select {
	case event := <-channel:
		t.Fatal("Failed mark published an event", event)
	default:
	}
	if _, err := s.dispatch(ctx, "app.state", Object{}); err != nil {
		t.Fatal("Read storage failure affected app data", err)
	}
}

func TestReadItemsRejectUnsupportedStorageAndAllowMissingReadonlyStorage(t *testing.T) {
	s := readItemsServer(t)
	readonly, err := openDatabase(s.database.path, true, false)
	if err != nil {
		t.Fatal(err)
	}
	defer readonly.Close()
	read, err := readonly.queryReadItems(context.Background(), []string{"https://example.com"})
	if err != nil || len(read) != 0 {
		t.Fatal("Missing read-only read state was not empty", err)
	}
	if _, err := os.Stat(s.database.readItemsPath()); !os.IsNotExist(err) {
		t.Fatal("Read-only lookup created storage", err)
	}
	db, err := sqliteOpen(s.database.readItemsPath(), false)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("PRAGMA user_version=99"); err != nil {
		t.Fatal(err)
	}
	db.Close()
	if _, err := s.database.queryReadItems(context.Background(), []string{"https://example.com"}); err == nil {
		t.Fatal("Unsupported read storage was accepted")
	}
	if _, err := s.dispatch(context.Background(), "app.state", Object{}); err != nil {
		t.Fatal("Unsupported read storage affected Workspace reads", err)
	}
}
