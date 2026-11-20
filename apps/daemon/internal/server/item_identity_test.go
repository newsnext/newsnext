package server

import (
	"path/filepath"
	"testing"

	"github.com/MoeForge/moego/json"
)

func TestRSSItemIDs(t *testing.T) {
	for _, test := range []struct{ body, id string }{
		{`<feed><entry><id>tag:example.test,2026:1</id><title>Post</title><link href="https://example.test/t/1#reply2"/></entry></feed>`, "tag:example.test,2026:1"},
		{`<feed><entry><id>opaque&amp;notin;</id><title>Post</title><link href="https://example.test/post"/></entry></feed>`, "opaque&notin;"},
		{`<rss><channel><item><guid isPermaLink="false">opaque:1</guid><title>Post</title><link>https://example.test/post</link></item></channel></rss>`, "opaque:1"},
		{`{"version":"https://jsonfeed.org/version/1.1","title":"Feed","items":[{"id":"/opaque?id=1#part","title":"Post","url":"https://example.test/post"}]}`, "/opaque?id=1#part"},
	} {
		parsed, err := parseRSS(t.Context(), []byte(test.body))
		if err != nil {
			t.Fatal(err)
		}
		items := array(jsonValue(parsed)["items"])
		if len(items) != 1 {
			t.Fatalf("Invalid parsed fixture %s: %s", test.body, raw(parsed))
		}
		item := object(items[0])
		if item["id"] != test.id {
			t.Fatalf("ID was lost or rewritten: %s", raw(parsed))
		}
	}
}

func TestStableItemIdentityInTimelineAndHistory(t *testing.T) {
	db, err := openDatabase(filepath.Join(t.TempDir(), "history.db"), false, true)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	feed := Object{"id": "forum:topics", "version": 1}
	load := func(at int64, url string) Load {
		return Load{Params: Object{}, FetchedAt: at, LoadedAt: at, Result: FeedResult{Feed: feed, Items: []json.RawMessage{raw(Object{"id": "topic:1", "url": url, "title": []any{"Post"}, "publishedAt": 100, "stats": Object{"comments": at}})}}}
	}
	before, after := load(1, "https://example.test/t/1#reply1"), load(2, "https://example.test/t/1#reply2")
	merged := mergeTimelineLoad(after, &before)
	if len(merged.Result.Items) != 1 || object(merged.Result.Items[0])["url"] != object(after.Result.Items[0])["url"] {
		t.Fatal("Timeline did not replace a changed link by ID")
	}
	for _, entry := range []Load{before, after} {
		if _, err := db.Retain("scope", entry); err != nil {
			t.Fatal(err)
		}
	}
	var count int
	if err := db.history.QueryRow("SELECT count(*) FROM history_items").Scan(&count); err != nil || count != 1 {
		t.Fatalf("Changed URL created another item: %d %v", count, err)
	}
	var datasetID string
	if err := db.history.QueryRow("SELECT id FROM history_datasets").Scan(&datasetID); err != nil {
		t.Fatal(err)
	}
	for _, at := range []int64{1, 2} {
		observed, err := db.observation(t.Context(), datasetID, at)
		if err != nil {
			t.Fatal(err)
		}
		item := object(array(object(observed["observation"])["items"])[0])
		if object(item["value"])["url"] != object([]Load{before, after}[at-1].Result.Items[0])["url"] {
			t.Fatal("History rewrote the historical URL")
		}
	}
	diff, err := db.compare(t.Context(), datasetID, 1, 2)
	if err != nil {
		t.Fatal(err)
	}
	if len(array(object(diff["diff"])["updated"])) != 1 || len(array(object(diff["diff"])["added"])) != 0 || len(array(object(diff["diff"])["missing"])) != 0 {
		t.Fatalf("Changed URL was not an update: %s", raw(diff))
	}
	card := scopedCard{ID: "card", Card: Card{FeedID: "forum:topics", HistoryScopeID: "scope", Patch: Object{}}}
	result, err := db.Search(t.Context(), []scopedCard{card}, Object{"deduplicateBy": "identity"})
	if err != nil {
		t.Fatal(err)
	}
	if len(array(result["items"])) != 1 || object(object(array(result["items"])[0])["value"])["url"] != "https://example.test/t/1#reply2" {
		t.Fatalf("Search did not keep the latest link: %s", raw(result))
	}
	other := after
	other.Params = Object{"channel": "other"}
	other.FetchedAt = 3
	if _, err := db.Retain("scope", other); err != nil {
		t.Fatal(err)
	}
	if err := db.history.QueryRow("SELECT count(*) FROM history_items").Scan(&count); err != nil || count != 2 {
		t.Fatalf("IDs collided across Feed streams: %d %v", count, err)
	}
	other = after
	other.FetchedAt = 4
	other.Result.Items = []json.RawMessage{raw(Object{"id": "topic:2", "url": "https://example.test/t/1#reply2", "title": []any{"Different"}, "publishedAt": 100})}
	if _, err := db.Retain("scope", other); err != nil {
		t.Fatal(err)
	}
	result, err = db.Search(t.Context(), []scopedCard{card}, Object{"deduplicateBy": "identity"})
	if err != nil || len(array(result["items"])) != 2 {
		t.Fatalf("Distinct IDs sharing a URL collided: %v %s", err, raw(result))
	}
}
