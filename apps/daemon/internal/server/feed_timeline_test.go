package server

import (
	"fmt"
	"path/filepath"
	"testing"

	"github.com/MoeForge/moego/json"
)

func timelineItems(first, last int) []json.RawMessage {
	items := []json.RawMessage{}
	for index := first; index >= last; index-- {
		items = append(items, raw(Object{"url": fmt.Sprintf("https://example.com/%d", index), "title": []any{fmt.Sprint(index)}, "publishedAt": index}))
	}
	return items
}

func TestTimelineCardAccumulation(t *testing.T) {
	for _, readonly := range []bool{false, true} {
		t.Run(fmt.Sprint("readonly=", readonly), func(t *testing.T) {
			database, err := openDatabase(filepath.Join(t.TempDir(), "history.db"), false, true)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { database.Close() })
			feed := Object{"id": "example:feed", "version": 1, "source": Object{"title": "Example", "color": "blue"}, "metadata": Object{"type": "timeline"}}
			card := Card{FeedID: "example:feed", HistoryScopeID: "daemon", Patch: Object{}}
			service := &Server{Config: Config{Readonly: readonly}, database: database, catalog: &catalog{feeds: map[string]Object{card.FeedID: feed}, sources: map[string]*Source{}}, workspace: &Workspace{state: workspaceFile{State: State{Data: ApplicationData{LiveCards: map[string]Card{"card": card}}}}}}
			execution := &feedExecution{feed: feed}
			seed := Load{Params: Object{}, FetchedAt: 1, LoadedAt: 1, Result: FeedResult{Feed: clone(feed), Items: timelineItems(40, 1)}}
			if _, _, err := database.retainContext(t.Context(), card.HistoryScopeID, seed, nil); err != nil {
				t.Fatal(err)
			}
			// Even a full first batch needs backfill when it contains duplicates.
			first := timelineItems(42, 41)
			for len(first) < maxFeedItems {
				first = append(first, first[0])
			}
			for index, batch := range [][]json.RawMessage{first, timelineItems(60, 35), timelineItems(70, 61)} {
				load := Load{Params: Object{}, FetchedAt: int64(index + 2), LoadedAt: int64(index + 2), Result: FeedResult{Feed: clone(feed), Items: batch}}
				collected, _, err := service.commitCardLoad(t.Context(), "card", card, execution, nil, load)
				if err != nil {
					t.Fatal(err)
				}
				if len(collected.Result.Items) != len(batch) {
					t.Fatal("Display accumulation changed the actual collection")
				}
				if index == 0 {
					// A later independent historical observation is not part of this display.
					// It would win the sort if a subsequent refresh repeated the initial backfill.
					unrelated := seed
					unrelated.FetchedAt = 90
					unrelated.Result.Items = timelineItems(999, 999)
					if _, _, err := database.retainContext(t.Context(), card.HistoryScopeID, unrelated, nil); err != nil {
						t.Fatal(err)
					}
					read, err := service.readCard(t.Context(), "card")
					if err != nil || len(array(object(jsonValue(read)["content"])["items"])) != 42 {
						t.Fatalf("Existing history did not backfill the small snapshot: %v, %s", err, raw(read))
					}
				}
			}
			read, err := service.readCard(t.Context(), "card")
			if err != nil {
				t.Fatal(err)
			}
			content := object(jsonValue(read)["content"])
			items := array(content["items"])
			if content["kind"] != "timeline" || len(items) != 50 || number(object(object(items[0])["value"])["publishedAt"]) != 70 || number(object(object(items[49])["value"])["publishedAt"]) != 21 {
				t.Fatalf("Timeline did not retain the newest 50 items: %s", raw(read))
			}
			// A new Feed version must not inherit the old version's items.
			feed["version"] = 2
			load := Load{Params: Object{}, LoadedAt: 4, FetchedAt: 4, Result: FeedResult{Feed: feed, Items: timelineItems(80, 80)}}
			_, _, err = service.commitCardLoad(t.Context(), "card", card, execution, nil, load)
			if err != nil {
				t.Fatal(err)
			}
			read, err = service.readCard(t.Context(), "card")
			if err != nil || len(array(object(jsonValue(read)["content"])["items"])) != 1 {
				t.Fatalf("Incompatible snapshot was merged: %v, %s", err, raw(read))
			}
		})
	}
}

func TestDisplaySnapshot(t *testing.T) {
	previous := cardSnapshot{Load: Load{Result: FeedResult{Metadata: Object{"type": "timeline"}, Items: timelineItems(3, 1)}}}
	display := func(load Load) cardSnapshot {
		t.Helper()
		saved, err := (&Database{}).displaySnapshot(t.Context(), "", load, &previous)
		if err != nil {
			t.Fatal(err)
		}
		return saved
	}
	for _, kind := range []string{"list", "ranking"} {
		load := Load{Result: FeedResult{Metadata: Object{"type": kind}, Items: timelineItems(4, 4)}}
		if len(display(load).Result.Items) != 1 {
			t.Fatalf("%s accumulated old items", kind)
		}
	}
	load := Load{Result: FeedResult{Metadata: Object{"type": "timeline"}, Items: timelineItems(4, 3)}}
	load.Result.Items[1] = raw(Object{"url": "https://example.com/3", "title": []any{"Updated"}, "publishedAt": 3, "stats": Object{"likes": 10}})
	merged := display(load)
	if len(merged.Result.Items) != 4 || feedText(object(merged.Result.Items[1])["title"]) != "Updated" {
		t.Fatal("New item did not win URL deduplication")
	}
	if len(previous.Result.Items) != 3 || len(load.Result.Items) != 2 {
		t.Fatal("Merge mutated the original loads")
	}
	previous.Result.Metadata = Object{"type": "ranking"}
	if len(display(load).Result.Items) != 2 {
		t.Fatal("Timeline inherited items from a ranking")
	}
	load.Result.Metadata = nil
	load.Result.Items = []json.RawMessage{raw(Object{"url": "/post", "title": []any{"Undated"}})}
	if len(display(load).Result.Items) != 1 {
		t.Fatal("Undated list became a timeline")
	}
}

func TestDeclaredFeedTypes(t *testing.T) {
	ctx := t.Context()
	for _, tc := range []struct{ declared, loaded, want string }{
		{"", "", "list"}, {"timeline", "", "timeline"}, {"list", "timeline", "timeline"},
		{"timeline", "ranking", "ranking"}, {"ranking", "list", "list"},
	} {
		meta, loaded := Object{}, Object{}
		if tc.declared != "" {
			meta["type"] = tc.declared
		}
		if tc.loaded != "" {
			loaded["type"] = tc.loaded
		}
		feed := Object{"id": "test:dynamic", "metadata": meta}
		load, err := finalizeFeedCollection(ctx, feed, Object{}, Object{"metadata": loaded, "items": []any{
			Object{"title": "First", "url": "/a", "publishedAt": 2}, Object{"title": "Second", "url": "/b", "publishedAt": 1},
		}})
		if err != nil {
			t.Fatal(err)
		}
		page, err := load.collection(true)
		if err != nil || page.Kind != tc.want {
			t.Fatalf("%+v: %v %s", tc, err, raw(page))
		}
	}
}

func TestTimelineSelectionAndSourceOrder(t *testing.T) {
	ctx := t.Context()
	items := make([]any, 55)
	for i := range items {
		items[i] = Object{"title": fmt.Sprint(i), "url": fmt.Sprintf("/%d", i), "publishedAt": i}
	}
	for _, kind := range []string{"ranking", "list", "timeline"} {
		feed := Object{"id": "test:items", "version": 1, "network": []any{}, "source": Object{"title": "Example", "color": "slate"}, "metadata": Object{"type": kind}}
		load, err := finalizeFeedCollection(ctx, feed, Object{}, Object{"items": items})
		if err != nil {
			t.Fatal(err)
		}
		if len(load.Result.Items) != 50 {
			t.Fatalf("%s returned %d", kind, len(load.Result.Items))
		}
		snapshot, err := (&Database{}).displaySnapshot(ctx, "", load, nil)
		if err != nil {
			t.Fatal(err)
		}
		first, last, sourceFirst := "/0", "/49", "/0"
		if kind == "timeline" {
			first, last, sourceFirst = "/54", "/5", "/5"
		}
		page, err := (&Server{}).outputFeed(load, nil)
		if err != nil {
			t.Fatal(err)
		}
		entries := page.Content.Items
		if object(entries[0].Value)["url"] != first || object(entries[49].Value)["url"] != last || (kind == "timeline" && entries[0].Position != 50) {
			t.Fatalf("%s: incorrect preview order or position", kind)
		}
		if object(snapshot.Result.Items[0])["url"] != first || object(snapshot.Result.Items[49])["url"] != last ||
			object(load.Result.Items[0])["url"] != sourceFirst {
			t.Fatalf("%s: incorrect order or limit", kind)
		}
	}
}

func TestTimelineStableTiesUndatedAndDuplicateIDs(t *testing.T) {
	entry := func(id string, date ...int) json.RawMessage {
		item := Object{"id": id, "title": []any{id}, "url": "/" + id}
		if len(date) > 0 {
			item["publishedAt"] = date[0]
		}
		return raw(item)
	}
	incoming := []json.RawMessage{entry("undated"), entry("zero", 0), entry("a", 2), entry("b", 2), entry("old", -1), entry("a", 2), entry("unknown")}
	load := Load{Result: FeedResult{Items: incoming, Metadata: Object{"type": "timeline"}}}
	saved, err := (&Database{}).displaySnapshot(t.Context(), "", load, nil)
	if err != nil {
		t.Fatal(err)
	}
	want := []json.RawMessage{incoming[2], incoming[3], incoming[1], incoming[4], incoming[0], incoming[6]}
	if canonical(saved.Result.Items) != canonical(want) {
		t.Fatal(string(raw(saved.Result.Items)))
	}
	next := Load{Result: FeedResult{Items: []json.RawMessage{entry("zero", 3), entry("c", 2)}, Metadata: Object{"type": "timeline"}}}
	merged, err := (&Database{}).displaySnapshot(t.Context(), "", next, &saved)
	if err != nil || canonical(merged.Result.Items) != canonical([]json.RawMessage{next.Result.Items[0], next.Result.Items[1], incoming[2], incoming[3], incoming[4], incoming[0], incoming[6]}) {
		t.Fatalf("refresh: %v %s", err, raw(merged.Result.Items))
	}
}

func TestTimelineOverflowPrioritizesDistinctPosts(t *testing.T) {
	items := append(timelineItems(51, 1), timelineItems(51, 49)...)
	selected := selectFeedItems(items, "timeline")
	display := func(items []json.RawMessage) []json.RawMessage {
		t.Helper()
		load := Load{Result: FeedResult{Items: items, Metadata: Object{"type": "timeline"}}}
		saved, err := (&Database{}).displaySnapshot(t.Context(), "", load, nil)
		if err != nil {
			t.Fatal(err)
		}
		return saved.Result.Items
	}
	visible := display(selected)
	if len(visible) != 50 || number(object(visible[49])["publishedAt"]) != 2 {
		t.Fatalf("newer post displaced by duplicate: %d posts", len(visible))
	}
	repeated := append(timelineItems(30, 1), timelineItems(30, 1)...)
	selected = selectFeedItems(repeated, "timeline")
	if len(selected) != 50 || len(display(selected)) != 30 {
		t.Fatal("did not retain repeated observations within the limit")
	}
}

func TestTimelineSkipsMalformedRetainedItems(t *testing.T) {
	app := builtinRSSTestServer(t)
	ctx := t.Context()
	feed := Object{"id": "example:feed", "version": 1, "metadata": Object{"type": "timeline"}}
	old := Load{FetchedAt: 1, LoadedAt: 1, Params: Object{}, Result: FeedResult{Feed: feed, Items: []json.RawMessage{raw(Object{"title": "Shorthand", "url": "https://example.com/old"})}}}
	old.Result.Items = append(old.Result.Items, timelineItems(1, 1)...)
	if _, _, err := app.database.retainContext(ctx, "scope", old, nil); err != nil {
		t.Fatal(err)
	}
	current := Load{FetchedAt: 2, LoadedAt: 2, Params: Object{}, Result: FeedResult{Feed: feed, Items: timelineItems(2, 2)}}
	for _, previous := range []*cardSnapshot{nil, {Load: old, stored: true}} {
		got, err := app.database.displaySnapshot(ctx, "scope", current, previous)
		if err != nil || canonical(got.Result.Items) != canonical(timelineItems(2, 1)) {
			t.Fatalf("expected fresh and valid retained articles: %s, %v", raw(got.Result.Items), err)
		}
	}
}
