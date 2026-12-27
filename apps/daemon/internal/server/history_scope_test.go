package server

import (
	"testing"

	"github.com/MoeForge/moego/json"
)

func TestHistoryBlockRulesFollowNormalizedStream(t *testing.T) {
	s := builtinRSSTestServer(t)
	ctx := t.Context()
	data := validationWorkspace(2, 0)
	data.LiveCards["card-0"].Patch["metadata"] = Object{"title": []any{"Markets"}}
	data.LiveCards["card-1"].Patch["params"] = Object{"limit": 20}
	if _, err := s.workspace.Mutate(ctx, func(state *State) (any, error) { state.Data = data; return nil, nil }); err != nil {
		t.Fatal(err)
	}

	// The first card requests the default. Its current binding points to v2,
	// but both versions belong to the same logical stream.
	var latest Load
	for _, v := range []struct{ version, limit int }{{1, 10}, {2, 10}, {1, 20}} {
		load := Load{Params: Object{"limit": v.limit}, FetchedAt: int64(v.version), Result: FeedResult{
			Feed:  Object{"id": "test:feed", "version": v.version, "params": Object{"limit": Object{"type": "number", "default": 10}}},
			Items: []json.RawMessage{raw(Object{"title": []any{"Sale"}, "url": "https://example.org/news"})},
		}}
		if v.version == 2 {
			latest = load
		}
		if _, err := s.database.Retain("history", load); err != nil {
			t.Fatal(err)
		}
	}
	request := requestKey("history", "test:feed", Object{})
	stream := fingerprint("stream", []any{"history", "test:feed", 2, Object{"limit": 10}})
	if _, err := s.database.history.Exec("INSERT INTO collection_bindings VALUES(?,?)", request, stream); err != nil {
		t.Fatal(err)
	}
	check := func(limit, expected int) {
		t.Helper()
		var id string
		if err := s.database.history.QueryRow("SELECT id FROM history_datasets WHERE feed_version=1 AND params_json=?", canonical(Object{"limit": limit})).Scan(&id); err != nil {
			t.Fatal(err)
		}
		page, err := s.queryHistory(ctx, Object{"type": "get", "datasetId": id, "observedAt": 1})
		if err != nil || len(array(object(page["observation"])["items"])) != expected {
			t.Fatalf("limit=%d expected %d items, got %v: %v", limit, expected, page, err)
		}
	}
	for _, rule := range []Object{
		{"scope": "liveCard", "target": "card-0", "field": "title", "text": "sale"},
		{"scope": "cardTitle", "target": "^markets$", "targetRegex": true, "field": "title", "text": "sale"},
	} {
		setNewsRules(t, s, rule)
		check(10, 0)
		check(20, 1)
	}
	// A manual refresh can save a projection before automatic collection
	// persists a binding. Edits to the parameters must invalidate that fallback.
	if _, err := s.database.history.Exec("DELETE FROM collection_bindings"); err != nil {
		t.Fatal(err)
	}
	projection := &cardProjection{id: "card-0", value: raw(cardSnapshot{Load: latest})}
	if _, _, err := s.database.retainContext(ctx, "history", latest, projection); err != nil {
		t.Fatal(err)
	}
	check(10, 0)
	if _, err := s.workspace.Mutate(ctx, func(state *State) (any, error) {
		state.Data.LiveCards["card-0"].Patch["params"] = Object{"limit": 30}
		return nil, nil
	}); err != nil {
		t.Fatal(err)
	}
	check(10, 1)
}

func TestHistoryTitleSearchIncludesEntityNames(t *testing.T) {
	db := readItemsServer(t).database
	card := scopedCard{"card", Card{HistoryScopeID: "history", FeedID: "test:feed"}}
	title := []any{"今日", "热榜", Object{"name": "人工智能", "url": "https://example.org/hidden"}}
	load := Load{Params: Object{}, FetchedAt: 1, Result: FeedResult{
		Feed:  Object{"id": "test:feed", "version": 1},
		Items: []json.RawMessage{raw(Object{"title": title, "url": "https://example.org/news"})},
	}}
	if _, err := db.Retain("history", load); err != nil {
		t.Fatal(err)
	}
	for keyword, expected := range map[string]int{"今日热榜": 1, "人工智能": 1, "hidden": 0} {
		result, err := db.search(t.Context(), []scopedCard{card}, Object{"keyword": keyword}, nil)
		if err != nil || len(array(result["items"])) != expected {
			t.Fatalf("keyword %q expected %d items, got %v: %v", keyword, expected, result, err)
		}
	}
}
