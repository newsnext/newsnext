package server

import (
	"context"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
)

func readItemsServer(t *testing.T) *Server {
	t.Helper()
	s := workspaceTestServer(t)
	db, err := openDatabase(filepath.Join(s.workspace.root, "data", "newsnext.history.db"), false, true)
	if err != nil {
		t.Fatal(err)
	}
	s.database = db
	t.Cleanup(func() { db.Close() })
	return s
}

func TestReadItemsShareCacheAndStayFeedScoped(t *testing.T) {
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
	events, cancel := s.Subscribe()
	defer cancel()
	var writes sync.WaitGroup
	for _, feedID := range []string{"source:first", "source:second", "source:first"} {
		writes.Go(func() {
			if _, err := s.dispatch(ctx, "app.markItemRead", Object{"feedId": feedID, "itemId": "shared-id"}); err != nil {
				t.Error(err)
			}
		})
	}
	writes.Wait()
	for range 3 {
		select {
		case event := <-events:
			payload := object(event.Payload)
			if event.Name != "itemsRead" || text(payload["feedId"]) == "" || !slices.Equal(payload["itemIds"].([]string), []string{"shared-id"}) {
				t.Fatal("invalid read event", event)
			}
			if err := validateOutput("event.itemsRead", jsonValueForSchema(event.Payload)); err != nil {
				t.Fatal(err)
			}
		default:
			t.Fatal("missing committed read event")
		}
	}
	var count int
	if err := s.database.cache.QueryRow("SELECT count(*) FROM read_items").Scan(&count); err != nil || count != 2 {
		t.Fatal("marks duplicated or lost", count, err)
	}
	for _, feedID := range []string{"source:first", "source:second", "source:unread"} {
		result, err := s.dispatch(ctx, "app.readItems", Object{"feedId": feedID, "itemIds": []string{"shared-id", "unread"}})
		expected := []string{}
		if feedID != "source:unread" {
			expected = []string{"shared-id"}
		}
		if err != nil || !slices.Equal(result.([]string), expected) {
			t.Fatal("lookup crossed Feed/item boundaries", result, err)
		}
	}
	if !reflect.DeepEqual(before, s.workspace.Read()) {
		t.Fatal("read status changed Workspace")
	}
	for path, data := range files {
		after, err := os.ReadFile(path)
		if err != nil || !slices.Equal(data, after) {
			t.Fatal("read status wrote main data", path, err)
		}
	}
	if _, err := os.Stat(filepath.Join(s.workspace.root, "data", "newsnext.read.db")); !os.IsNotExist(err) {
		t.Fatal("created standalone read database", err)
	}
	s.database.Close()
	readonly, err := openDatabase(s.database.path, true, false)
	if err != nil {
		t.Fatal(err)
	}
	defer readonly.Close()
	read, err := readonly.queryReadItems(ctx, "source:first", []any{"shared-id"})
	if err != nil || !slices.Equal(read, []string{"shared-id"}) {
		t.Fatal("read state did not persist", read, err)
	}
	if err := readonly.markItemRead(ctx, "source:first", "new"); err == nil {
		t.Fatal("read-only mark succeeded")
	}
}

func TestReadItemsValidationAndFailureIsolation(t *testing.T) {
	s := readItemsServer(t)
	ctx := context.Background()
	for _, input := range []Object{{}, {"feedId": "feed"}, {"feedId": "feed", "itemId": 1}, {"feedId": "", "itemId": "id"}, {"feedId": "feed", "itemId": " "}, {"feedId": "feed", "itemId": "id", "extra": true}, {"url": "https://example.com"}} {
		if _, err := s.dispatch(ctx, "app.markItemRead", input); err == nil {
			t.Fatal("invalid mark accepted", input)
		}
	}
	if _, err := s.dispatch(ctx, "app.readItems", Object{"feedId": "feed", "itemIds": []any{1}}); err == nil {
		t.Fatal("non-string item accepted")
	}
	ids := make([]any, maxReadItemBatch+1)
	for i := range ids {
		ids[i] = strconv.Itoa(i)
	}
	maxID := strings.Repeat("é", 4096) // Exactly 8192 UTF-8 bytes.
	ids[0] = maxID
	if _, err := s.dispatch(ctx, "app.readItems", Object{"feedId": "feed", "itemIds": ids[:maxReadItemBatch]}); err != nil {
		t.Fatal(err)
	}
	if _, err := validateRequest("app.readItems", Object{"feedId": "feed", "itemIds": ids}); err == nil {
		t.Fatal("unbounded request accepted")
	}
	if _, err := s.database.queryReadItems(ctx, "feed", ids); err == nil {
		t.Fatal("unbounded query accepted")
	}
	for _, id := range []string{" ", maxID + "a"} {
		if _, err := s.dispatch(ctx, "app.readItems", Object{"feedId": "feed", "itemIds": []any{"valid", id}}); err == nil {
			t.Fatal("invalid read item ID accepted")
		}
	}
	// Arbitrary item IDs are accepted, including URLs used as fallback IDs.
	if err := s.database.markItemRead(ctx, "feed", "https://example.com/item"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.database.cache.Exec(`CREATE TRIGGER reject_read BEFORE INSERT ON read_items BEGIN SELECT RAISE(ABORT,'test write failure'); END`); err != nil {
		t.Fatal(err)
	}
	events, cancel := s.Subscribe()
	defer cancel()
	if _, err := s.dispatch(ctx, "app.markItemRead", Object{"feedId": "feed", "itemId": "failed"}); err == nil {
		t.Fatal("failed write succeeded")
	}
	select {
	case event := <-events:
		t.Fatal("failed mark published event", event)
	default:
	}
	if _, err := s.dispatch(ctx, "app.state", Object{}); err != nil {
		t.Fatal("cache failure blocked app state", err)
	}
}

func TestReadItemsCacheCanBeDeleted(t *testing.T) {
	s := readItemsServer(t)
	ctx := context.Background()
	path := s.database.path
	if err := s.database.markItemRead(ctx, "feed", "id"); err != nil {
		t.Fatal(err)
	}
	var cachePath string
	if err := s.database.cache.QueryRow("SELECT file FROM pragma_database_list WHERE name='main'").Scan(&cachePath); err != nil {
		t.Fatal(err)
	}
	s.database.Close()
	if err := os.Remove(cachePath); err != nil {
		t.Fatal(err)
	}
	readonly, err := openDatabase(path, true, false)
	if err != nil {
		t.Fatal(err)
	}
	read, err := readonly.queryReadItems(ctx, "feed", []any{"id"})
	readonly.Close()
	if err != nil || len(read) != 0 {
		t.Fatal("missing read-only cache not empty", read, err)
	}
	if _, err := os.Stat(cachePath); !os.IsNotExist(err) {
		t.Fatal("read-only lookup created cache", err)
	}
	reopened, err := openDatabase(path, false, false)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	read, err = reopened.queryReadItems(ctx, "feed", []any{"id"})
	if err != nil || len(read) != 0 {
		t.Fatal("cleared cache restored old state", read, err)
	}
	if err := reopened.markItemRead(ctx, "feed", "new"); err != nil {
		t.Fatal(err)
	}
}
