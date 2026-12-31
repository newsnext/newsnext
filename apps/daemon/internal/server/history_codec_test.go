package server

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"fmt"
	"path/filepath"
	"strings"
	"testing"

	"github.com/MoeForge/moego/json"
)

func TestHistoryCompressionReopen(t *testing.T) {
	path := filepath.Join(t.TempDir(), "history.db")
	db, err := openDatabase(path, false, true)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	ctx := t.Context()
	load := Load{FetchedAt: 1, Params: Object{}, Result: FeedResult{Feed: Object{"id": "test:feed", "version": 1}}}
	for i := range 510 {
		load.Result.Items = append(load.Result.Items, raw(Object{"id": fmt.Sprint(i), "url": fmt.Sprintf("https://example.test/%d", i), "title": fmt.Sprintf("title %d", i), "content": strings.Repeat("测试 information ", 20)}))
	}
	if _, err = db.Retain("s", load); err != nil {
		t.Fatal(err)
	}
	if err = db.trainHistoryDictionaries(ctx); err != nil {
		t.Fatal(err)
	}
	checkStorageCount(t, db.history, "SELECT count(*) FROM history_dictionaries", 1)
	load.FetchedAt = 2
	load.Result.Items = []json.RawMessage{raw(Object{"id": "0", "url": "https://example.test/changed", "title": "changed", "content": strings.Repeat("测试 information ", 20)})}
	if _, err = db.Retain("s", load); err != nil {
		t.Fatal(err)
	}
	checkStorageCount(t, db.history, "SELECT count(*) FROM history_contents WHERE observed_id='0' AND observed_url='https://example.test/changed' AND typeof(payload)='blob'", 1)
	if err = db.Close(); err != nil {
		t.Fatal(err)
	}
	reader, err := openDatabase(path, true, false)
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Close()
	dataset, err := scanDataset(reader.history.QueryRow("SELECT " + datasetColumns + " FROM history_datasets"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = reader.observation(ctx, &dataset, 2, nil); err != nil {
		t.Fatal(err)
	}
	result, err := reader.search(ctx, []scopedCard{{"card", Card{FeedID: "test:feed", HistoryScopeID: "s", Patch: Object{}}}}, Object{"keyword": "changed", "deduplicateBy": "title"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	items := result["items"].([]any)
	if len(items) != 1 || canonical(object(items[0])["value"]) != canonical(load.Result.Items[0]) {
		t.Fatal("incorrect decompressed item")
	}
	if _, err = reader.codec.decode([]driver.Value{[]byte("not zstd")}); err == nil {
		t.Fatal("accepted corrupt frame")
	}
}

func TestIdenticalCollectionReuse(t *testing.T) {
	d := readItemsServer(t).database
	ctx := context.Background()
	load := Load{FetchedAt: 10, Params: Object{}, Result: FeedResult{Feed: Object{"id": "site:feed", "version": 1}, Metadata: Object{"title": "Feed"}, Items: []json.RawMessage{raw(Object{"url": "url", "title": "first"})}}}
	retain := func(at int64, changed bool) {
		t.Helper()
		load.FetchedAt = at
		_, got, err := d.retainContext(ctx, "scope", load, nil)
		if err != nil || got != changed {
			t.Fatalf("at %d: changed=%v err=%v", at, got, err)
		}
	}
	retain(10, true)
	exec := func(query string) {
		t.Helper()
		if _, err := d.history.Exec(query); err != nil {
			t.Fatal(err)
		}
	}
	exec("CREATE TRIGGER reject_rescan BEFORE INSERT ON history_search_items BEGIN SELECT RAISE(FAIL,'rescanned'); END")
	retain(11, false)
	checkStorageCount(t, d.history, "SELECT count(*) FROM history_search_items WHERE observed_at=11", 1)
	checkStorageCount(t, d.history, "SELECT count(*) FROM history_observations", 2)
	checkStorageCount(t, d.history, "SELECT count(*) FROM history_metadata", 1)
	exec("DROP TRIGGER reject_rescan")
	old := load.Result.Items
	load.Result.Feed["version"] = 2
	load.Result.Items = []json.RawMessage{raw(Object{"url": "url", "title": "another"})}
	retain(12, true)
	load.Result.Feed["version"] = 1
	load.Result.Items = old
	retain(13, false)
	retain(9, false)
	checkStorageCount(t, d.history, "SELECT count(*) FROM history_search_items WHERE observed_at=13 AND title_folded='first'", 1)
	exec("DELETE FROM history_search_items")
	retain(14, false)
	checkStorageCount(t, d.history, "SELECT count(*) FROM history_search_items WHERE observed_at=14", 1)
	if err := d.transactionContext(ctx, func(tx *sql.Tx) error { _, err := pruneHistory(ctx, tx, []historyFilter{{cutoff: 15}}); return err }); err != nil {
		t.Fatal(err)
	}
	checkStorageCount(t, d.history, "SELECT count(*) FROM history_metadata", 0)
}

func TestCompressedSearchPageRetriesDuplicatePrefix(t *testing.T) {
	d := readItemsServer(t).database
	cards := []scopedCard{{"card", Card{HistoryScopeID: "s", FeedID: "test:feed", Patch: Object{}}}}
	load := Load{FetchedAt: 1, Params: Object{}, Result: FeedResult{Feed: Object{"id": "test:feed", "version": 1}}}
	for i := range 15 {
		title := "common"
		if i >= 12 {
			title = fmt.Sprintf("common %d", i)
		}
		load.Result.Items = append(load.Result.Items, raw(Object{"url": fmt.Sprintf("https://example.test/%02d", i), "title": title, "publishedAt": 100 - i, "content": strings.Repeat("compress ", 60)}))
	}
	if _, err := d.Retain("s", load); err != nil {
		t.Fatal(err)
	}
	query := Object{"deduplicateBy": "title", "limit": 1, "keyword": "common"}
	for i, want := range []string{"common", "common 12", "common 13", "common 14"} {
		res, err := d.search(t.Context(), cards, query, nil)
		if err != nil {
			t.Fatal(err)
		}
		items := res["items"].([]any)
		query["cursor"] = res["nextCursor"]
		if len(items) != 1 || text(object(object(items[0])["value"])["title"]) != want || res["hasMore"] != (i < 3) {
			t.Fatalf("page %d: %s", i, raw(res))
		}
	}
}
