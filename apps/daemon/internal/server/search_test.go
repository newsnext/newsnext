package server

import (
	"database/sql"
	"testing"

	"github.com/MoeForge/moego/json"
)

func TestHistorySearchCompactIndex(t *testing.T) {
	d := readItemsServer(t).database
	cards := []scopedCard{}
	for _, feed := range []string{"site:first", "site:second"} {
		cards = append(cards, scopedCard{feed, Card{HistoryScopeID: "scope", FeedID: feed, Patch: Object{}}})

		title := "人工智能 abcdef 🐱中文 a\"bc"
		if feed == "site:second" {
			// All three probes match, but the fragments are not contiguous.
			title = "人工智 工智能 abc bcd def"
		}
		load := Load{Params: Object{}, FetchedAt: 1, Result: FeedResult{Feed: Object{"id": feed, "version": 1}, Items: []json.RawMessage{raw(Object{"url": "url", "title": title, "summary": "正文内容"})}}}
		if _, err := d.Retain("scope", load); err != nil {
			t.Fatal(err)
		}
	}
	check := func(keyword string, full bool, want int) {
		t.Helper()
		result, err := d.search(t.Context(), cards, Object{"keyword": keyword, "fullText": full}, nil)
		if err != nil {
			t.Fatal(err)
		}
		if got := len(result["items"].([]any)); got != want {
			t.Fatalf("%q full=%v: got %d want %d", keyword, full, got, want)
		}
	}
	for _, keyword := range []string{"人工智能", "ABCDEF", "🐱中文", "a\"bc"} {
		check(keyword, false, 1)
		check(keyword, true, 1)
	}
	check("人工", false, 2)
	check("正文内容", false, 0)
	check("正文内容", true, 2)
	// Only the full text affects the trigram index. Storage accounting can
	// still write other tables, so compare the index itself.
	index := func() string {
		t.Helper()
		var blocks string
		if err := d.history.QueryRow("SELECT group_concat(hex(block)) FROM (SELECT block FROM history_search_fts_data ORDER BY id)").Scan(&blocks); err != nil {
			t.Fatal(err)
		}
		return blocks
	}
	before := index()
	if _, err := d.history.Exec("UPDATE history_search_items SET observed_at=3,title_folded='仅标题变更',text_folded=text_folded"); err != nil {
		t.Fatal(err)
	}
	if index() != before {
		t.Fatal("title-only edit rewrote the full-text index")
	}
	check("仅标题变更", false, 2)
	check("仅标题变更", true, 0)
	check("人工智能", true, 1)
	if _, err := d.history.Exec("UPDATE history_search_items SET title_folded='更新标题',text_folded='新的正文'"); err != nil {
		t.Fatal(err)
	}
	check("人工智能", false, 0)
	check("更新标题", false, 2)
	check("新的正文", true, 2)
}

func TestSearchReferencesAndDeduplication(t *testing.T) {
	d := readItemsServer(t).database
	ctx := t.Context()
	cards := []scopedCard{{"card", Card{HistoryScopeID: "scope", FeedID: "site:feed", Patch: Object{}}}}
	load := Load{Params: Object{}, Result: FeedResult{Feed: Object{"id": "site:feed", "version": 1}}}
	for _, stamp := range []int64{2, 1} {
		load.FetchedAt = stamp
		load.Result.Items = []json.RawMessage{
			raw(Object{"id": "a", "url": "https://test/a", "title": "same", "stats": Object{"score": stamp}}),
			raw(Object{"url": "https://test/b", "title": "same", "stats": Object{"score": stamp}}),
			raw(Object{"url": "https://test/c", "title": "other"}),
		}
		if _, err := d.Retain("scope", load); err != nil {
			t.Fatal(err)
		}
	}
	checkStorageCount(t, d.history, "SELECT count(*) FROM history_streams", 1)
	checkStorageCount(t, d.history, "SELECT count(*) FROM history_contents WHERE typeof(fingerprint)='blob' AND length(fingerprint)=32", 3)
	for key, want := range map[string]int{"identity": 3, "url": 3, "title": 2, "stats.score": 2, "stats": 2, "missing": 3} {
		r, err := d.search(ctx, cards, Object{"deduplicateBy": key}, nil)
		if err != nil {
			t.Fatal(err)
		}
		rows := r["items"].([]any)
		if len(rows) != want {
			t.Fatalf("%s: got %d items want %d", key, len(rows), want)
		}
		for _, item := range rows {
			var value Object
			if err = json.Unmarshal(object(item)["value"].(json.RawMessage), &value); err != nil {
				t.Fatal(err)
			}
			if text(value["url"]) == "" || (value["title"] == "same" && number(object(value["stats"])["score"]) != 2) {
				t.Fatalf("incorrect reconstructed item: %v", value)
			}
		}
	}
	load.FetchedAt = 3
	load.Result.Items = []json.RawMessage{raw(Object{"id": "a", "url": "https://test/changed", "title": "new"})}
	if _, err := d.Retain("scope", load); err != nil {
		t.Fatal(err)
	}
	checkStorageCount(t, d.history, "SELECT count(*) FROM history_search_items WHERE metric_id IS NULL AND url='https://test/changed'", 1)
}

func TestCleanupProtectsSearchReferences(t *testing.T) {
	s := readItemsServer(t)
	d := s.database
	ctx := t.Context()
	load := Load{FetchedAt: 1, Params: Object{}, Result: FeedResult{Feed: Object{"id": "site:feed", "version": 1}, Items: []json.RawMessage{raw(Object{"url": "https://test/item", "title": "kept", "stats": Object{"score": 1}})}}}
	if _, err := d.Retain("scope", load); err != nil {
		t.Fatal(err)
	}
	// Model a document that outlives the observation retaining its snapshot.
	if _, err := d.history.Exec("UPDATE history_search_items SET observed_at=2"); err != nil {
		t.Fatal(err)
	}
	for _, cutoff := range []int64{2, 3} {
		err := d.transactionContext(ctx, func(tx *sql.Tx) error {
			_, err := pruneHistory(ctx, tx, []historyFilter{{cutoff: cutoff}})
			return err
		})
		if err != nil {
			t.Fatal(err)
		}
		checkStorageCount(t, d.history, "SELECT count(*) FROM history_observations", 0)
		for _, table := range []string{"history_streams", "history_contents", "history_metrics", "history_search_items"} {
			checkStorageCount(t, d.history, "SELECT count(*) FROM "+table, int(3-cutoff))
		}
	}
}
