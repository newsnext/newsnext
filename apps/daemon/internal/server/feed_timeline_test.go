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
			feed := Object{"id": "example:feed", "version": 1, "metadata": Object{}}
			card := Card{FeedID: "example:feed", HistoryScopeID: "daemon", Patch: Object{}}
			service := &Server{Config: Config{Readonly: readonly}, database: database, catalog: &catalog{feeds: map[string]Object{card.FeedID: feed}, sources: map[string]*Source{}}, workspace: &Workspace{state: workspaceFile{State: State{Data: ApplicationData{LiveCards: map[string]Card{"card": card}}}}}}
			execution := &feedExecution{feed: feed}
			seed := Load{Params: Object{}, FetchedAt: 1, LoadedAt: 1, Result: FeedResult{Feed: clone(feed), Items: timelineItems(40, 1)}}
			if _, _, err := database.retainContext(t.Context(), card.HistoryScopeID, seed, nil); err != nil {
				t.Fatal(err)
			}
			for index, batch := range [][]json.RawMessage{timelineItems(42, 41), timelineItems(60, 35), timelineItems(70, 61)} {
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
	previous := cardSnapshot{Load: Load{Result: FeedResult{Items: timelineItems(3, 1)}}, TimelineInitialized: true}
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
	load := Load{Result: FeedResult{Items: timelineItems(4, 3)}}
	load.Result.Items[1] = raw(Object{"url": "https://example.com/3", "title": []any{"Updated"}, "publishedAt": 3, "stats": Object{"likes": 10}})
	merged := display(load)
	if len(merged.Result.Items) != 4 || feedText(object(merged.Result.Items[1])["title"]) != "Updated" {
		t.Fatal("New item did not win URL deduplication")
	}
	if len(previous.Result.Items) != 3 || len(load.Result.Items) != 2 {
		t.Fatal("Merge mutated the original loads")
	}
	load.Result.Items = []json.RawMessage{raw(Object{"url": "/post", "title": []any{"Undated"}})}
	if len(display(load).Result.Items) != 1 {
		t.Fatal("Undated list became a timeline")
	}
}
