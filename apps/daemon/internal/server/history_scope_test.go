package server

import (
	"slices"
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

func TestHistoryDatasetsByPlacementAndCollectionTime(t *testing.T) {
	s := builtinRSSTestServer(t)
	ctx := t.Context()
	data := validationWorkspace(3, 0)
	data.LiveCards["card-1"].Patch["params"] = Object{"limit": 10}
	data.LiveCards["card-2"].Patch["params"] = Object{"limit": 20}
	if _, err := s.workspace.Mutate(ctx, func(state *State) (any, error) { state.Data = data; return nil, nil }); err != nil {
		t.Fatal(err)
	}
	for _, sample := range []struct{ version, limit, at int }{{1, 10, 100}, {1, 10, 400}, {2, 10, 200}, {2, 20, 300}} {
		load := Load{Params: Object{"limit": sample.limit}, FetchedAt: int64(sample.at), Result: FeedResult{
			Feed:  Object{"id": "test:feed", "version": sample.version},
			Items: []json.RawMessage{raw(Object{"title": []any{"News"}, "url": "https://example.org/news"})},
		}}
		if _, err := s.database.Retain("history", load); err != nil {
			t.Fatal(err)
		}
	}
	// The saved request on card-0 resolves to the same stream as card-1.
	request := requestKey("history", "test:feed", Object{})
	stream := fingerprint("stream", []any{"history", "test:feed", 2, Object{"limit": 10}})
	if _, err := s.database.history.Exec("INSERT INTO collection_bindings VALUES(?,?)", request, stream); err != nil {
		t.Fatal(err)
	}
	page := func(input Object) ([]Dataset, string) {
		t.Helper()
		input["type"] = "datasets"
		result, err := s.dispatch(ctx, "history.query", input)
		if err != nil {
			t.Fatal(err)
		}
		cursor := text(object(result)["nextCursor"])
		if (cursor != "") != boolean(object(result)["hasMore"]) {
			t.Fatal(result)
		}
		return object(result)["datasets"].([]Dataset), cursor
	}
	ids := []string{"card-0", "card-1"}
	first, cursor := page(Object{"cardIds": ids, "limit": 1})
	if len(first) != 1 || !slices.Equal(first[0].CardIDs, ids) || first[0].FeedVersion != 1 || cursor == "" {
		t.Fatal(first, cursor)
	}
	second, last := page(Object{"cardIds": ids, "limit": 1, "cursor": cursor})
	if len(second) != 1 || !slices.Equal(second[0].CardIDs, ids) || second[0].FeedVersion != 2 || last != "" {
		t.Fatal(second, last)
	}
	if _, err := s.dispatch(ctx, "history.query", Object{"type": "datasets", "cardIds": []string{"missing"}}); err == nil {
		t.Fatal("unknown card scope accepted")
	}
	window, _ := page(Object{"cardIds": []string{"card-0"}, "from": 100, "to": 200})
	if len(window) != 2 || !slices.Equal(window[0].CardIDs, []string{"card-0"}) || window[0].LastObservedAt != 400 {
		t.Fatal(window)
	}
	for _, input := range []Object{{"cardIds": []string{}}, {"cardIds": ids, "from": 201, "to": 399}, {"from": 101, "to": 199}} {
		if datasets, _ := page(input); len(datasets) != 0 {
			t.Fatal(input, datasets)
		}
	}
	all, _ := page(Object{})
	if len(all) != 3 || all[0].CardIDs != nil {
		t.Fatal(all)
	}
}

func TestScopedHistoryWindows(t *testing.T) {
	s := builtinRSSTestServer(t)
	ctx := t.Context()
	data := validationWorkspace(2, 0)
	if _, err := s.workspace.Mutate(ctx, func(state *State) (any, error) { state.Data = data; return nil, nil }); err != nil {
		t.Fatal(err)
	}
	news := func(id, title string) json.RawMessage {
		return raw(Object{"id": id, "title": []any{title}, "url": "https://example.test/" + title})
	}
	for _, sample := range []struct {
		at      int64
		version int
		items   []json.RawMessage
	}{
		{90, 1, []json.RawMessage{news("before", "Before")}},
		{100, 1, []json.RawMessage{news("hot", "Old"), news("gone", "Gone")}},
		{150, 1, []json.RawMessage{news("middle", "Middle")}},
		{200, 1, []json.RawMessage{news("new", "Sale"), news("hot", "Updated")}},
		{200, 2, []json.RawMessage{news("once", "Once")}},
		{210, 2, []json.RawMessage{news("after", "After")}},
	} {
		load := Load{Params: Object{}, FetchedAt: sample.at, Result: FeedResult{Feed: Object{"id": "test:feed", "version": sample.version}, Metadata: Object{"type": "ranking"}, Items: sample.items}}
		if _, err := s.database.Retain("history", load); err != nil {
			t.Fatal(err)
		}
	}
	setNewsRules(t, s, Object{"scope": "liveCard", "target": "card-0", "field": "title", "text": "sale"})
	page := func(method string, input Object) Object {
		t.Helper()
		value, err := s.dispatch(ctx, "history."+method, input)
		if err != nil {
			t.Fatal(err)
		}
		return object(value)
	}
	query := Object{"boardIds": data.BoardOrder, "from": 100, "to": 200, "limit": 1}
	var times []int64
	seen := map[string]bool{}
	for {
		result := page("collected", query)
		rows := array(result["observations"])
		if len(rows) != 1 || len(times) >= 4 {
			t.Fatal(result)
		}
		row := object(rows[0])
		at := int64(number(row["observedAt"]))
		times = append(times, at)
		if at == 200 {
			seen[text(row["datasetId"])] = true
			if number(row["feedVersion"]) == 1 && len(array(row["items"])) != 2 {
				t.Fatal(row)
			}
		}
		if !slices.Equal(stringArray(row["cardIds"]), []string{"card-0", "card-1"}) || row["feedId"] != "test:feed" {
			t.Fatal(row)
		}
		if result["hasMore"] == false {
			break
		}
		query["cursor"] = result["nextCursor"]
	}
	if !slices.Equal(times, []int64{200, 200, 150, 100}) || len(seen) != 2 {
		t.Fatal(times, seen)
	}
	delete(query, "cursor")
	result := page("changes", query)
	rows := array(result["changes"])
	if len(rows) != 1 || result["hasMore"] != false {
		t.Fatal(rows)
	}
	diff := object(rows[0])
	if number(diff["beforeObservedAt"]) != 100 || number(diff["afterObservedAt"]) != 200 || number(diff["feedVersion"]) != 1 {
		t.Fatal(diff)
	}
	for _, key := range []string{"added", "missing", "moved", "updated"} {
		if len(array(diff[key])) != 1 {
			t.Fatal(key, diff)
		}
	}
	move := object(array(diff["moved"])[0])
	if object(move["identity"])["id"] != "hot" || number(move["beforePosition"]) != 1 || number(move["afterPosition"]) != 2 {
		t.Fatal(move)
	}
	query["cardIds"] = []string{"card-0"}
	if diff := object(array(page("changes", query)["changes"])[0]); len(array(diff["added"])) != 0 {
		t.Fatal(diff)
	}
	// Widening the interval adds a second comparison. Its cursor must not
	// shorten either dataset's original window.
	query["to"] = 210
	first := page("changes", query)
	query["cursor"] = first["nextCursor"]
	last := page("changes", query)
	if first["hasMore"] != true || last["hasMore"] != false ||
		number(object(array(first["changes"])[0])["feedVersion"]) != 2 ||
		number(object(array(last["changes"])[0])["beforeObservedAt"]) != 100 {
		t.Fatal(first, last)
	}
	for _, field := range []string{"boardIds", "cardIds"} {
		if len(array(page("collected", Object{field: []string{}, "from": 0, "to": 200})["observations"])) != 0 {
			t.Fatal(field)
		}
	}
	for _, input := range []Object{{"from": 200, "to": 100}, {"from": 0, "to": 200, "cursor": "bad"}, {"from": 0, "to": 200, "boardIds": []string{"missing"}}, {"from": 0, "to": 200, "limit": 0}, {"from": 0}} {
		if _, err := s.dispatch(ctx, "history.changes", input); err == nil {
			t.Fatal(input)
		}
	}
}
