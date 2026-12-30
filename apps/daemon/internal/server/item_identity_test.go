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
	feed := Object{"id": "forum:topics", "version": 1, "metadata": Object{"type": "timeline"}}
	load := func(at int64, url string) Load {
		return Load{Params: Object{}, FetchedAt: at, LoadedAt: at, Result: FeedResult{Feed: feed, Items: []json.RawMessage{raw(Object{"id": "topic:1", "url": url, "title": []any{"Post"}, "publishedAt": 100, "stats": Object{"comments": at}})}}}
	}
	before, after := load(1, "https://example.test/t/1#reply1"), load(2, "https://example.test/t/1#reply2")
	merged, err := db.displaySnapshot(t.Context(), "scope", after, &cardSnapshot{Load: before})
	if err != nil {
		t.Fatal(err)
	}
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
	dataset, err := scanDataset(db.history.QueryRow("SELECT " + datasetColumns + " FROM history_datasets"))
	if err != nil {
		t.Fatal(err)
	}
	for _, at := range []int64{1, 2} {
		observed, err := db.observation(t.Context(), &dataset, at, nil)
		if err != nil {
			t.Fatal(err)
		}
		item := object(array(object(observed["observation"])["items"])[0])
		if object(item["value"])["url"] != object([]Load{before, after}[at-1].Result.Items[0])["url"] {
			t.Fatal("History rewrote the historical URL")
		}
	}
	diff, err := db.compare(t.Context(), &dataset, 1, 2, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(array(object(diff["diff"])["updated"])) != 1 || len(array(object(diff["diff"])["added"])) != 0 || len(array(object(diff["diff"])["missing"])) != 0 {
		t.Fatalf("Changed URL was not an update: %s", raw(diff))
	}
	card := scopedCard{ID: "card", Card: Card{FeedID: "forum:topics", HistoryScopeID: "scope", Patch: Object{}}}
	result, err := db.search(t.Context(), []scopedCard{card}, Object{"deduplicateBy": "identity"}, nil)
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
	result, err = db.search(t.Context(), []scopedCard{card}, Object{"deduplicateBy": "identity"}, nil)
	if err != nil || len(array(result["items"])) != 2 {
		t.Fatalf("Distinct IDs sharing a URL collided: %v %s", err, raw(result))
	}
	result, err = db.search(t.Context(), []scopedCard{card}, Object{"deduplicateBy": "url", "limit": 500}, nil)
	if err != nil || len(array(result["items"])) != 1 || object(object(array(result["items"])[0])["value"])["id"] != "topic:2" {
		t.Fatalf("Latest-by-URL did not select the newest observation: %v %s", err, raw(result))
	}
	result, err = db.search(t.Context(), []scopedCard{card}, Object{"deduplicateBy": "title", "keyword": "different", "from": 1}, nil)
	if err != nil || len(array(result["items"])) != 1 || object(object(array(result["items"])[0])["value"])["id"] != "topic:2" {
		t.Fatalf("Field deduplication with search filters failed: %v %s", err, raw(result))
	}
}

func TestLoaderListOverridePreservesFeedOrder(t *testing.T) {
	feed := Object{"id": "test:list", "version": 1, "source": Object{"title": "Test", "color": "blue"}, "metadata": Object{"type": "ranking"}}
	items := []any{Object{"title": "One", "url": "/1"}, Object{"title": "Two", "url": "/2"}}
	load, err := finalizeFeedCollection(t.Context(), feed, Object{}, Object{"metadata": Object{"type": "list"}, "items": items})
	if err != nil {
		t.Fatal(err)
	}
	card := Card{FeedID: "test:list", Patch: Object{}}
	state, err := cardReadState(t.Context(), "card", card, feed, false, &cardSnapshot{Load: load}, 1)
	if err != nil {
		t.Fatal(err)
	}
	content := state.Content
	rows := content.Items
	if content.Kind != "list" || rows[1].Position != 2 || object(load.Result.Items[1])["position"] != nil {
		t.Fatalf("loader override lost its kind or order: %s %s", raw(state), raw(load))
	}
}

func TestRankingMovementDoesNotEditContent(t *testing.T) {
	ctx := t.Context()
	db := builtinRSSTestServer(t).database
	policy := newPolicy()
	a := Object{"title": "A", "url": "https://example.test/a"}
	b := Object{"title": "B", "url": "https://example.test/b"}
	feed := Object{"id": "test:top", "version": 1, "metadata": Object{"type": "list"}}
	for i, items := range [][]any{{a, b}, {b, a}} {
		load, err := finalizeFeedCollection(ctx, feed, Object{}, Object{"metadata": Object{"type": "ranking"}, "items": items})
		if err != nil {
			t.Fatal(err)
		}
		page, err := load.collection(true)
		if err != nil || page.Items[1].Position != 2 || object(load.Result.Items[1])["position"] != nil || a["position"] != nil || b["position"] != nil {
			t.Fatalf("invalid ranking or input mutation: %s", raw(load))
		}
		load.FetchedAt = int64(i + 1)
		policy.observe(load)
		if _, err := db.Retain("scope", load); err != nil {
			t.Fatal(err)
		}
	}
	if policy.Changes["edited"] != 0 || policy.Changes["moved"] != 2 {
		t.Fatal(policy.Changes)
	}
	checkStorageCount(t, db.history, "SELECT count(*) FROM history_contents", 2)
	checkStorageCount(t, db.history, "SELECT count(*) FROM history_contents WHERE json_type(history_json(payload), '$.position') IS NOT NULL", 0)
	checkStorageCount(t, db.history, "SELECT count(*) FROM (SELECT content_id FROM history_snapshot_items GROUP BY content_id HAVING count(DISTINCT position)=2)", 2)
	dataset, err := scanDataset(db.history.QueryRow("SELECT " + datasetColumns + " FROM history_datasets"))
	if err != nil {
		t.Fatal(err)
	}
	compared, err := db.compare(ctx, &dataset, 1, 2, nil)
	diff := object(compared["diff"])
	if err != nil || len(array(diff["updated"])) != 0 || len(array(diff["moved"])) != 2 {
		t.Fatalf("expected only rank changes: %v %s", err, raw(diff))
	}
}

func TestCollectionPolicyStableIdentityAcrossRestarts(t *testing.T) {
	first := Load{FetchedAt: 1, Result: FeedResult{Feed: Object{"id": "test:feed"}, Items: []json.RawMessage{
		raw(Object{"id": "topic", "url": "https://example.test/old"}),
		raw(Object{"id": "second", "url": "https://example.test/shared"}),
		raw(Object{"url": "https://example.test/shared"}),
	}}}
	next := first
	next.FetchedAt = 2
	next.Result.Items = []json.RawMessage{
		first.Result.Items[1],
		raw(Object{"id": "topic", "url": "https://example.test/shared"}),
		first.Result.Items[2],
	}
	policy := newPolicy()
	policy.observe(first)
	restored := newPolicy()
	if err := json.Unmarshal(raw(policy), restored); err != nil {
		t.Fatal(err)
	}
	restored.restore()
	restored.observe(next)
	if got := canonical(restored.Changes); got != canonical(Object{"added": 0, "removed": 0, "edited": 1, "moved": 2}) {
		t.Fatalf("A changed link or overlapping URL lost its identity: %s", got)
	}
	next.FetchedAt++
	next.Result.Items = next.Result.Items[1:]
	restored.observe(next)
	if got := canonical(restored.Changes); got != canonical(Object{"added": 0, "removed": 1, "edited": 0, "moved": 2}) {
		t.Fatalf("Removing one explicit ID affected the other items at the same URL: %s", got)
	}
}

func TestCollectionPolicyRetainsFreshBaselineAcrossFailures(t *testing.T) {
	item := func(id, path string) json.RawMessage {
		return raw(Object{"id": id, "url": "https://example.test/" + path})
	}
	a, b, c := item("a", "a"), item("b", "b"), item("c", "c")
	load := Load{FetchedAt: 1, Result: FeedResult{Feed: Object{"id": "test:feed"}, Items: []json.RawMessage{a}}}
	policy := newPolicy()
	policy.observe(load)
	load.FetchedAt = 2
	load.Result.Items = []json.RawMessage{a, b, c}
	policy.observe(load)
	baseline := canonical(policy.Last)
	wantChanges := canonical(Object{"added": 2, "removed": 0, "edited": 0, "moved": 0})
	for _, code := range []string{"NETWORK_ERROR", "NETWORK_ERROR", "BROWSER_DISCONNECTED"} {
		policy.failed(fail(code, "offline"))
		if *policy.Outcome != "error" || *policy.ErrorCode != code || canonical(policy.Last) != baseline || canonical(policy.Changes) != wantChanges {
			t.Fatalf("Failure lost the last successful comparison: %s", raw(policy))
		}
	}
	restored := newPolicy()
	if err := json.Unmarshal(raw(policy), restored); err != nil {
		t.Fatal(err)
	}
	restored.restore()
	load.Result.Items = []json.RawMessage{item("b", "b-new"), item("d", "d"), a}
	for _, sample := range []struct {
		at        int64
		protected bool
	}{{3, true}, {1, false}, {2, false}, {now() + 60000, false}} {
		load.FetchedAt, load.FetchProtected = sample.at, sample.protected
		restored.observe(load)
		if *restored.Outcome != "cached" || *restored.Fetched != 2 || *restored.Changed != 2 || canonical(restored.Last) != baseline || canonical(restored.Changes) != wantChanges {
			t.Fatalf("Cached result changed the successful baseline: %s", raw(restored))
		}
	}
	load.FetchedAt, load.FetchProtected = 3, false
	restored.observe(load)
	wantChanges = canonical(Object{"added": 1, "removed": 1, "edited": 1, "moved": 2})
	if *restored.Outcome != "fresh" || *restored.Fetched != 3 || *restored.Changed != 3 || restored.Error != nil || canonical(restored.Changes) != wantChanges {
		t.Fatalf("Recovery failed to compare the last successful items by stable ID: %s", raw(restored))
	}
}

func TestCollectionPolicyRecoversFromFutureTimestamp(t *testing.T) {
	policy := newPolicy()
	load := Load{FetchedAt: 7, Result: FeedResult{Feed: Object{"id": "test:feed"}}}
	policy.observe(load)

	// A timestamp invalidated during restoration must not block the next successful load.
	policy.Last.Fetched = now() + 60000
	policy.Fetched = &policy.Last.Fetched
	policy.restore()
	load.FetchedAt = 8
	policy.observe(load)
	if *policy.Outcome != "fresh" || policy.Last == nil || policy.Last.Fetched != 8 {
		t.Fatalf("A discarded future timestamp blocked a fresh sample: %s", raw(policy))
	}
}

func TestCollectionChangesUseFirstOccurrence(t *testing.T) {
	first := collectionItem{Key: "id:a", Revision: "first"}
	second := collectionItem{Key: "id:a", Revision: "second"}
	other := collectionItem{Key: "id:b", Revision: "other"}
	before := []collectionItem{first, other, second}
	changed := compareCollectionItems(before, []collectionItem{first, other})
	if canonical(changed) != canonical(emptyCollectionChanges()) {
		t.Fatalf("secondary occurrence changed the comparison: %s", raw(changed))
	}
}

func TestBlockingDoesNotReclassifyACollection(t *testing.T) {
	load := Load{Result: FeedResult{Items: []json.RawMessage{
		raw(Object{"title": []any{"Hidden"}}),
		raw(Object{"title": []any{"Visible"}, "publishedAt": 1}),
	}}}
	page, err := load.collection(true)
	if err != nil {
		t.Fatal(err)
	}
	testNewsRules(t, Object{"scope": "all", "text": "hidden", "field": "title"}).filter("example:feed", "", "").project(page)
	items := page.Items
	if page.Kind != "list" || len(items) != 1 || items[0].Position != 2 {
		t.Fatalf("filtered collection changed kind or position: %s", raw(page))
	}
}
