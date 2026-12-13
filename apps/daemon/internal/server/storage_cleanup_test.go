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
	if err := s.database.prepareStorageIndex(ctx); err != nil {
		t.Fatal(err)
	}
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
	key := requestKey("scope", "example:feed", Object{})
	if _, err := s.cleanStorage(ctx, "history", "30", []string{key}, storageRange{}); err == nil || !strings.Contains(err.Error(), "reject") {
		t.Fatalf("expected rollback from reject_cleanup, got %v", err)
	}
	checkStorageCount(t, db, "SELECT count(*) FROM history_observations", 3)
	checkStorageCount(t, db, "SELECT count(*) FROM history_search_items", 4)
	if _, err := db.Exec("DROP TRIGGER reject_cleanup"); err != nil {
		t.Fatal(err)
	}
	preview, err := s.storagePreview(ctx, storageRange{})
	if err != nil || preview["streams"].(map[string]storageCounts)[key]["30"] <= 0 {
		t.Fatal(preview, err)
	}
	for _, period := range []string{"30", "all"} {
		result, err := s.dispatch(ctx, "app.cleanStorage", Object{"category": "history", "olderThan": period, "streamKeys": []string{key}})
		if err != nil || object(result)["compacted"] != true {
			t.Fatalf("%v %v", result, err)
		}
		checkStorageCount(t, db, "SELECT count(*) FROM pragma_foreign_key_check", 0)
		checkStorageCount(t, db, "SELECT count(*) FROM card_snapshots", 1)
		checkStorageCount(t, db, "SELECT count(*) FROM sqlite_schema WHERE name='cleanup_card'", 0)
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
	for _, input := range []Object{{}, {"category": "history", "olderThan": "all"}, {"category": "history", "streamKeys": []string{}, "olderThan": "all"}, {"category": "workspace", "olderThan": "all"}, {"category": "read", "olderThan": "0"}, {"category": "requests", "olderThan": "7"}} {
		if _, err = s.dispatch(ctx, "app.cleanStorage", input); err == nil {
			t.Fatal(input)
		}
	}
	if err := s.database.prepareStorageIndex(ctx); err != nil {
		t.Fatal(err)
	}
	preview, err := s.storagePreview(ctx, storageRange{})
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
	if err := s.database.prepareStorageIndex(ctx); err != nil {
		t.Fatal(err)
	}
	preview, err := s.storagePreview(ctx, storageRange{})
	if err != nil {
		t.Fatal(err)
	}
	sources := preview["streams"].(map[string]storageCounts)
	if len(sources) != 2 || sources[requestKey("worker", "first:news", Object{"page": 1})]["all"] <= sources[requestKey("worker", "first:news", Object{"page": 1})]["30"] || sources[requestKey("worker", "second:news", Object{"page": 1})]["30"] == 0 {
		t.Fatal(preview)
	}
	if err = s.applyStorageRetention(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err = s.dispatch(ctx, "app.cleanStorage", Object{"streamKeys": []string{requestKey("worker", "first:news", Object{"page": 1})}, "category": "history", "olderThan": "all"}); err != nil {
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
	if w.state.Retention != (storageRetention{History: "7", Read: "7"}) {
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
	if err := s.compactStorage(ctx); err != nil {
		t.Fatal(err)
	}
	after := measure()
	if storageFileTotal(after) >= storageFileTotal(before) || number(after["free"]) >= number(before["free"]) {
		t.Fatalf("before=%v after=%v", before, after)
	}
	checkStorageCount(t, db, "SELECT count(*) FROM read_items WHERE item_id='keep'", 1)
}

func TestStorageIndexAndMultiSourceCleanup(t *testing.T) {
	s := readItemsServer(t)
	ctx := t.Context()
	d := s.database
	retain := func(id string, at int64) {
		load := Load{Params: Object{}, FetchedAt: at, Result: FeedResult{Feed: Object{"id": id + ":news", "version": 1, "metadata": Object{"type": "ranking"}}, Items: []json.RawMessage{raw(Object{"title": id, "url": "https://example.test/" + id})}}}
		if _, err := d.Retain("worker", load); err != nil {
			t.Fatal(err)
		}
	}
	retain("one", 1)
	retain("two", 2)
	if err := d.prepareStorageIndex(ctx); err != nil {
		t.Fatal(err)
	}
	retain("three", 3)
	retain("one", now())
	check := func() {
		t.Helper()
		for _, table := range storageTables {
			query := "SELECT coalesce(sum(" + strings.ReplaceAll(table.weight, "@", "v") + "),0)=(SELECT coalesce(sum(weight),0) FROM storage_hours_v1 WHERE kind='" + table.table + "') FROM " + table.table + " v"
			checkStorageCount(t, d.history, query, 1)
		}
	}
	check()
	result, err := s.dispatch(ctx, "app.cleanStorage", Object{"category": "history", "olderThan": "7", "streamKeys": []string{requestKey("worker", "one:news", Object{}), requestKey("worker", "two:news", Object{})}})
	if err != nil || number(object(result)["removed"]) != 3 {
		t.Fatal(result, err)
	}
	check()
	checkStorageCount(t, d.history, "SELECT count(*) FROM history_datasets WHERE source_id IN ('one','three')", 2)
	preview, err := s.storagePreview(ctx, storageRange{})
	if err != nil {
		t.Fatal(err)
	}
	sources := preview["streams"].(map[string]storageCounts)
	if len(sources) != 2 || sources[requestKey("worker", "one:news", Object{})]["7"] != 0 || sources[requestKey("worker", "three:news", Object{})]["7"] <= 0 {
		t.Fatal(sources)
	}
}

func TestStorageFeedRange(t *testing.T) {
	s := readItemsServer(t)
	ctx := t.Context()
	db := s.database.history
	const start, end = 24 * storageHour, 48 * storageHour
	for _, id := range []string{"site:hot", "site:other", "different:hot"} {
		for i, stamp := range []int64{start - 1, start, end - 1, end} {
			name := id + string(rune('a'+i))
			load := Load{Params: Object{}, FetchedAt: stamp, Result: FeedResult{Feed: Object{"id": id, "version": 1, "metadata": Object{"type": "ranking"}}, Items: []json.RawMessage{raw(Object{"title": name, "url": "https://example.test/" + name})}}}
			if _, err := s.database.Retain("worker", load); err != nil {
				t.Fatal(err)
			}
		}
	}
	if err := s.database.prepareStorageIndex(ctx); err != nil {
		t.Fatal(err)
	}
	span := Object{"start": start, "end": end}
	preview := func() storageCounts {
		v, err := s.dispatch(ctx, "app.storagePreview", Object{"range": span})
		if err != nil {
			t.Fatal(err)
		}
		return object(v)["streams"].(map[string]storageCounts)[requestKey("worker", "site:hot", Object{})]
	}
	if n := preview(); n["custom"] <= 0 || n["custom"] >= n["all"] {
		t.Fatal(n)
	}
	req := Object{"category": "history", "streamKeys": []string{requestKey("worker", "site:hot", Object{})}, "olderThan": "custom"}
	for _, bad := range []Object{{"start": end, "end": start}, {"start": end, "end": end}, {"end": end}} {
		req["range"] = bad
		if _, err := s.dispatch(ctx, "app.cleanStorage", req); err == nil {
			t.Fatal("accepted invalid range", bad)
		}
	}
	req["range"] = span
	result, err := s.dispatch(ctx, "app.cleanStorage", req)
	if err != nil || number(object(result)["removed"]) != 4 {
		t.Fatal(result, err)
	}
	checkStorageCount(t, db, "SELECT count(*) FROM history_observations", 10)
	checkStorageCount(t, db, "SELECT count(*) FROM history_search_items", 10)
	checkStorageCount(t, db, "SELECT count(*) FROM history_search_items WHERE title_folded IN ('site:hota','site:hotd')", 2)
	checkStorageCount(t, db, "SELECT count(*) FROM history_observations o JOIN history_datasets d ON d.id=o.dataset_id WHERE d.feed_id!='site:hot'", 8)
	if n := preview(); n["custom"] != 0 || n["all"] <= 0 {
		t.Fatal(n)
	}
}

func TestStorageLiveCardTitlesAndSharedHistory(t *testing.T) {
	s := readItemsServer(t)
	ctx := t.Context()
	feed := "example:news"
	def := Object{"id": feed, "version": 1, "metadata": Object{"type": "ranking", "title": []any{"News"}}, "params": Object{"topic": Object{"type": "text"}}}
	s.catalog = &catalog{feeds: map[string]Object{feed: def}}
	params := func(topic string) Object { return Object{"topic": topic} }
	key := func(topic string) string { return requestKey("scope", feed, params(topic)) }
	cards := map[string]Card{}
	for _, id := range []string{"custom", "loaded", "other"} {
		topic := "a"
		if id == "other" {
			topic = "b"
		}
		cards[id] = Card{FeedID: feed, HistoryScopeID: "scope", CreatedAt: 1, Patch: Object{"params": params(topic)}, InitialMetadata: Object{"title": []any{"Initial"}}}
	}
	cards["custom"].Patch["metadata"] = Object{"title": "Renamed"}
	var board Board
	board.Now.LiveCards = []string{"custom", "loaded", "other"}
	s.workspace.state.Data = ApplicationData{LiveCards: cards, BoardOrder: []string{"board"}, Boards: map[string]Board{"board": board}}
	for i, topic := range []string{"a", "b", "old"} {
		load := Load{Params: params(topic), FetchedAt: int64(i + 1), Result: FeedResult{Feed: def, Metadata: Object{"title": []any{"Latest", Object{"name": "Tech"}}}, Items: []json.RawMessage{raw(Object{"title": topic, "url": "https://example.test/" + topic})}}}
		if _, err := s.database.Retain("scope", load); err != nil {
			t.Fatal(err)
		}
		if i == 0 {
			if _, err := s.database.history.Exec("INSERT INTO card_snapshots(card_id,scope_id,card_created_at,snapshot_json,observation_id) SELECT 'loaded','scope',1,?,id FROM history_observations WHERE observed_at=1", string(raw(load))); err != nil {
				t.Fatal(err)
			}
		}
	}
	if err := s.database.prepareStorageIndex(ctx); err != nil {
		t.Fatal(err)
	}
	preview, err := s.storagePreview(ctx, storageRange{})
	if err != nil {
		t.Fatal(err)
	}
	names := preview["cardTitles"].(map[string][]string)
	if strings.Join(names[key("a")], "/") != "Renamed/Latest · Tech" || strings.Join(names[key("b")], "/") != "Initial" || len(names[key("old")]) != 0 {
		t.Fatal(names)
	}
	if len(preview["streams"].(map[string]storageCounts)) != 3 || preview["titles"].(map[string]string)[feed] != "News" {
		t.Fatal(preview)
	}
	result, err := s.dispatch(ctx, "app.cleanStorage", Object{"category": "history", "olderThan": "all", "streamKeys": []string{key("b")}})
	if err != nil || number(object(result)["removed"]) != 2 {
		t.Fatal(result, err)
	}
	checkStorageCount(t, s.database.history, "SELECT count(*) FROM history_search_items WHERE title_folded IN ('a','old')", 2)
	checkStorageCount(t, s.database.history, "SELECT count(*) FROM history_observations WHERE observed_at IN (1,3)", 2)
}

func TestStorageMissingSourceDefinitions(t *testing.T) {
	s := readItemsServer(t)
	ctx := t.Context()
	s.catalog = testCatalog(t)
	plugin := filepath.Join(s.catalog.config.Plugins, "demo")
	root := s.catalog.config.Sources
	directory := filepath.Join(root, "local", "source.json")
	for path, body := range map[string]string{
		directory:                                                   catalogDefinition,
		filepath.Join(root, "flat.json"):                            catalogDefinition,
		filepath.Join(root, "invalid.json"):                         "invalid JSON",
		filepath.Join(plugin, "plugin.json"):                        `{"name":"Demo"}`,
		filepath.Join(plugin, "sources", "provided", "source.json"): catalogDefinition,
	} {
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.catalog.Refresh(ctx); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"local:feed", "local:legacy", "flat:feed", "invalid:feed", "provided:feed", "rss:feed", "absent:feed"} {
		source, _, _ := strings.Cut(id, ":")
		feed := Object{"id": id, "version": 1, "metadata": Object{"type": "ranking"}}
		load := Load{Params: Object{}, FetchedAt: 1, Result: FeedResult{Feed: feed, Metadata: Object{"title": []any{"Last", source}}, Items: []json.RawMessage{raw(Object{"title": source, "url": "https://example.test/" + source})}}}
		if _, err := s.database.Retain("scope", load); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.database.prepareStorageIndex(ctx); err != nil {
		t.Fatal(err)
	}
	check := func(expectLocal bool, removedID string) {
		t.Helper()
		p, err := s.storagePreview(ctx, storageRange{})
		if err != nil {
			t.Fatal(err)
		}
		missing := p["missingSources"].(map[string]bool)
		if !missing["absent"] || missing["local"] != expectLocal || missing["flat"] || missing["invalid"] || missing["provided"] || missing["rss"] {
			t.Fatal(missing)
		}
		removed := p["removedFeeds"].(map[string]bool)
		if (removedID == "" && len(removed) != 0) || (removedID != "" && (len(removed) != 1 || !removed[removedID])) {
			t.Fatalf("removed feeds %v, expected %q", removed, removedID)
		}
		titles := p["historyTitles"].(map[string]string)
		if titles[requestKey("scope", "absent:feed", Object{})] != "Last · absent" {
			t.Fatal(titles)
		}
	}
	check(false, "local:legacy")
	if err := os.Remove(directory); err != nil {
		t.Fatal(err)
	}
	check(true, "")
	if err := os.WriteFile(directory, []byte(catalogDefinition), 0600); err != nil {
		t.Fatal(err)
	}
	check(false, "local:legacy")
	updated := strings.Replace(catalogDefinition, `"id":"feed"`, `"id":"legacy"`, 1)
	if err := os.WriteFile(directory, []byte(updated), 0600); err != nil {
		t.Fatal(err)
	}
	if err := s.catalog.Refresh(ctx); err != nil {
		t.Fatal(err)
	}
	check(false, "local:feed")
}

func TestStorageRetentionOverrides(t *testing.T) {
	s := readItemsServer(t)
	ctx := t.Context()
	s.catalog = testCatalog(t)
	if err := os.WriteFile(filepath.Join(s.catalog.config.Sources, "local.json"), []byte(catalogDefinition), 0600); err != nil {
		t.Fatal(err)
	}
	if err := s.catalog.Refresh(ctx); err != nil {
		t.Fatal(err)
	}
	var board Board
	board.Now.LiveCards = []string{"live"}
	s.workspace.state.Data = ApplicationData{LiveCards: map[string]Card{"live": {FeedID: "local:feed", HistoryScopeID: "current", CreatedAt: 1}}, BoardOrder: []string{"board"}, Boards: map[string]Board{"board": board}}
	for scope, feed := range map[string]string{"current": "local:feed", "old": "local:feed", "gone": "local:legacy", "missing": "absent:feed"} {
		for i, age := range []int64{40, 10, 2, 0} {
			name := scope + string(rune('a'+i))
			load := Load{Params: Object{}, FetchedAt: now() - age*dayMillis, Result: FeedResult{Feed: Object{"id": feed, "version": 1, "metadata": Object{"type": "ranking"}}, Items: []json.RawMessage{raw(Object{"title": name, "url": "https://example.test/" + name})}}}
			if _, err := s.database.Retain(scope, load); err != nil {
				t.Fatal(err)
			}
		}
	}
	set := func(category, days string) {
		t.Helper()
		if _, err := s.dispatch(ctx, "app.storageRetention", Object{"category": category, "days": days}); err != nil {
			t.Fatal(err)
		}
	}
	set("detached", "3")
	set("missing", "forever")
	set("removed", "14")
	check := func(current, old, gone, missing int) {
		t.Helper()
		if err := s.applyStorageRetention(ctx); err != nil {
			t.Fatal(err)
		}
		for scope, want := range map[string]int{"current": current, "old": old, "gone": gone, "missing": missing} {
			checkStorageCount(t, s.database.history, "SELECT count(*) FROM history_search_items WHERE title_folded LIKE '"+scope+"%'", want)
		}
		checkStorageCount(t, s.database.history, "SELECT count(*) FROM history_observations", current+old+gone+missing)
		checkStorageCount(t, s.database.history, "SELECT count(*) FROM pragma_foreign_key_check", 0)
	}
	check(4, 2, 3, 4)
	set("history", "1")
	check(1, 2, 3, 4)
	set("removed", "inherit")
	set("detached", "forever")
	check(1, 2, 1, 4)
	for _, category := range []string{"history", "read"} {
		if _, err := s.updateStorageRetention(category, "inherit"); err == nil {
			t.Fatal("base rule cannot inherit")
		}
	}
}
