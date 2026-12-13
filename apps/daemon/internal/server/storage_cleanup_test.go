package server

import (
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/MoeForge/moego/json"
)

func checkStorageCount(t *testing.T, db *sql.DB, query string, want int) {
	t.Helper()
	var n int
	if err := db.QueryRow(query).Scan(&n); err != nil || n != want {
		t.Fatalf("%s: got %d want %d, %v", query, n, want, err)
	}
}

func TestCleanHistoryKeepsProjectedAndSharedRecords(t *testing.T) {
	s := readItemsServer(t)
	db := s.database.history
	ctx := t.Context()
	load := Load{Params: Object{}, Result: FeedResult{Feed: Object{"id": "example:feed", "version": 1, "metadata": Object{"type": "ranking"}}}}
	for i, stamp := range []int64{1, 2, now()} {
		load.FetchedAt = stamp
		title := []string{"orphan", "protected", "current"}[i]
		load.Result.Items = []json.RawMessage{raw(Object{"url": "https://example.test/" + title, "title": title, "stats": Object{"score": i}}), raw(Object{"url": "https://example.test/shared", "title": "shared"})}
		if _, err := s.database.Retain("scope", load); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.Exec("INSERT INTO card_snapshots(card_id,scope_id,card_created_at,snapshot_json,observation_id) SELECT 'card','scope',1,'{}',id FROM history_observations WHERE observed_at=2"); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("CREATE TRIGGER reject_cleanup BEFORE DELETE ON history_contents BEGIN SELECT RAISE(ABORT,'reject'); END"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.cleanStorage(ctx, "history", "30", ""); err == nil {
		t.Fatal("cleanup unexpectedly succeeded")
	}
	checkStorageCount(t, db, "SELECT count(*) FROM history_observations", 3)
	checkStorageCount(t, db, "SELECT count(*) FROM history_search_items", 4)
	if _, err := db.Exec("DROP TRIGGER reject_cleanup"); err != nil {
		t.Fatal(err)
	}
	preview, err := s.storagePreview(ctx)
	if err != nil || preview["history"].(storageCounts)["30"] != 3 || preview["history"].(storageCounts)["all"] != 6 {
		t.Fatal(preview, err)
	}
	for _, period := range []string{"30", "all"} {
		result, err := s.dispatch(ctx, "app.cleanStorage", Object{"category": "history", "olderThan": period})
		if err != nil || object(result)["compacted"] != true {
			t.Fatalf("%v %v", result, err)
		}
		checkStorageCount(t, db, "SELECT count(*) FROM pragma_foreign_key_check", 0)
		checkStorageCount(t, db, "SELECT count(*) FROM card_snapshots", 1)
		if period == "30" {
			checkStorageCount(t, db, "SELECT observation_count FROM history_datasets", 2)
			checkStorageCount(t, db, "SELECT count(*) FROM history_contents", 3)
			checkStorageCount(t, db, "SELECT count(*) FROM history_search_fts WHERE history_search_fts MATCH 'current'", 1)
			checkStorageCount(t, db, "SELECT count(*) FROM history_search_fts WHERE history_search_fts MATCH 'orphan'", 0)
			if _, err := db.Exec("INSERT INTO history_search_fts(history_search_fts,rank) VALUES('integrity-check',1)"); err != nil {
				t.Fatal(err)
			}
		} else {
			checkStorageCount(t, db, "SELECT observation_count FROM history_datasets", 1)
			checkStorageCount(t, db, "SELECT last_observed_at FROM history_datasets", 2)
			checkStorageCount(t, db, "SELECT count(*) FROM history_contents", 2)
			checkStorageCount(t, db, "SELECT count(*) FROM history_search_items", 0)
		}
	}
}

func TestStorageUsageAndScopedCleanup(t *testing.T) {
	s := readItemsServer(t)
	ctx := t.Context()
	usage, err := s.storageUsage(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"history", "cache", "workspace"} {
		if number(usage[key]) <= 0 {
			t.Fatal(usage)
		}
	}
	db := s.database.cache
	if _, err = db.Exec("INSERT INTO read_items VALUES('feed','old',1),('feed','new',?);", now()); err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec("INSERT INTO cache_entries VALUES('app-feed','a',1,NULL,hex(zeroblob(524288))),('widget-snapshot:','w',1,NULL,'{}')"); err != nil {
		t.Fatal(err)
	}
	for _, input := range []Object{{}, {"category": "workspace", "olderThan": "all"}, {"category": "read", "olderThan": "0"}, {"category": "requests", "olderThan": "7"}} {
		if _, err = s.dispatch(ctx, "app.cleanStorage", input); err == nil {
			t.Fatal(input)
		}
	}
	preview, err := s.storagePreview(ctx)
	if err != nil || preview["read"].(storageCounts)["7"] != 1 || preview["read"].(storageCounts)["all"] != 2 || number(preview["requests"]) != 1 {
		t.Fatal(preview, err)
	}
	before, err := s.storageUsage(ctx)
	if err != nil {
		t.Fatal(err)
	}
	events, cancel := s.Subscribe()
	defer cancel()
	for _, input := range []Object{{"category": "requests", "olderThan": "all"}, {"category": "read", "olderThan": "7"}} {
		result, err := s.dispatch(ctx, "app.cleanStorage", input)
		if err != nil || number(object(result)["removed"]) != 1 {
			t.Fatalf("%v %v", result, err)
		}
	}
	select {
	case e := <-events:
		if e.Name != "itemsRead.cleared" {
			t.Fatal(e)
		}
	default:
		t.Fatal("missing read invalidation")
	}
	after, err := s.storageUsage(ctx)
	if err != nil || storageFileTotal(after) >= storageFileTotal(before) || before["workspace"] != after["workspace"] {
		t.Fatalf("unexpected sizes before %v after %v: %v", before, after, err)
	}
	var namespace, item string
	if err = db.QueryRow("SELECT namespace,item_id FROM cache_entries,read_items").Scan(&namespace, &item); err != nil || namespace != "widget-snapshot:" || item != "new" {
		t.Fatal(err, namespace, item)
	}
}

func TestStorageSourceAndRetention(t *testing.T) {
	s := readItemsServer(t)
	ctx := t.Context()
	db := s.database
	for _, source := range []string{"first", "second"} {
		for _, stamp := range []int64{1, now()} {
			load := Load{Params: Object{"page": 1}, FetchedAt: stamp, Result: FeedResult{Feed: Object{"id": source + ":news", "version": 1, "metadata": Object{"type": "ranking"}}, Items: []json.RawMessage{raw(Object{"title": source, "url": "https://example.test/" + source})}}}
			if _, err := db.Retain("worker", load); err != nil {
				t.Fatal(err)
			}
		}
	}
	if _, err := db.cache.Exec("INSERT INTO read_items VALUES('feed','old',1),('feed','new',?)", now()); err != nil {
		t.Fatal(err)
	}
	preview, err := s.storagePreview(ctx)
	if err != nil {
		t.Fatal(err)
	}
	sources := preview["sources"].(map[string]storageCounts)
	if len(sources) != 2 || sources["first"]["all"] <= sources["first"]["30"] || sources["second"]["30"] == 0 {
		t.Fatal(preview)
	}
	if err = s.applyStorageRetention(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err = s.dispatch(ctx, "app.cleanStorage", Object{"sourceId": "first", "category": "history", "olderThan": "all"}); err != nil {
		t.Fatal(err)
	}
	checkStorageCount(t, db.history, "SELECT count(*) FROM history_datasets WHERE source_id='first'", 0)
	checkStorageCount(t, db.history, "SELECT count(*) FROM history_observations", 2)
	checkStorageCount(t, db.history, "SELECT count(*) FROM history_search_items WHERE title_folded='second'", 1)
	checkStorageCount(t, db.history, "SELECT count(*) FROM history_search_items WHERE title_folded='first'", 0)
	checkStorageCount(t, db.cache, "SELECT count(*) FROM read_items", 2)
	for _, category := range []string{"history", "read"} {
		if _, err = s.dispatch(ctx, "app.storageRetention", Object{"category": category, "days": "7"}); err != nil {
			t.Fatal(err)
		}
	}
	w, err := openWorkspace(s.workspace.root, true, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer w.Close()
	if w.state.Retention != (storageRetention{"7", "7"}) {
		t.Fatal(w.state.Retention)
	}
	if err = s.applyStorageRetention(ctx); err != nil {
		t.Fatal(err)
	}
	checkStorageCount(t, db.history, "SELECT count(*) FROM history_observations", 1)
	checkStorageCount(t, db.cache, "SELECT count(*) FROM read_items", 1)
	if _, err = s.updateStorageRetention("read", "all"); err == nil {
		t.Fatal("accepted destructive retention")
	}
	if r, err := s.updateStorageRetention("read", "forever"); err != nil || r.Read != "" || r.History != "7" {
		t.Fatal(r, err)
	}
}

func storageFileTotal(usage Object) int64 {
	var total int64
	for _, key := range []string{"history", "cache", "workspace", "free", "sidecars"} {
		total += usage[key].(int64)
	}
	return total
}

func TestCompactStoragePreservesRecordsAndAccountsForFiles(t *testing.T) {
	s := readItemsServer(t)
	ctx := t.Context()
	db := s.database.cache
	if _, err := db.Exec("INSERT INTO read_items VALUES('feed','keep',1); INSERT INTO cache_entries VALUES('test','big',1,NULL,hex(zeroblob(524288)));DELETE FROM cache_entries;PRAGMA wal_checkpoint(TRUNCATE)"); err != nil {
		t.Fatal(err)
	}
	measure := func() Object {
		t.Helper()
		stats, err := s.storageUsage(ctx)
		if err != nil {
			t.Fatal(err)
		}
		var sum int64
		for _, path := range []string{s.database.path, s.database.cachePath, s.workspace.path} {
			files, err := filepath.Glob(path + "*")
			if err != nil {
				t.Fatal(err)
			}
			for _, file := range files {
				if strings.Contains(file, "writer-lock") {
					continue
				}
				info, err := os.Stat(file)
				if err != nil {
					t.Fatal(err)
				}
				sum += info.Size()
			}
		}
		if sum != storageFileTotal(stats) {
			t.Fatalf("files=%d stats=%v", sum, stats)
		}
		return stats
	}
	before := measure()
	if number(before["free"]) < 1048576 {
		t.Fatalf("missing free pages: %v", before)
	}
	if _, err := s.dispatch(ctx, "app.compactStorage", Object{}); err != nil {
		t.Fatal(err)
	}
	after := measure()
	if storageFileTotal(after) >= storageFileTotal(before) || number(after["free"]) >= number(before["free"]) {
		t.Fatalf("before=%v after=%v", before, after)
	}
	checkStorageCount(t, db, "SELECT count(*) FROM read_items WHERE item_id='keep'", 1)
}
