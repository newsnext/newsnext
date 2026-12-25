package server

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"
)

func (c *collector) key(card Card) string {
	return collectionKey(c.streamKey(requestKey(card.HistoryScopeID, card.FeedID, object(card.Patch["params"]))), card.BrowserConnectionID)
}

func TestCollectorSchedulesFromInternalLoad(t *testing.T) {
	app := builtinRSSTestServer(t)
	var requests atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		fmt.Fprint(w, `<rss><channel><title>Example</title><item><title>Post</title><link>https://example.com/post</link></item></channel></rss>`)
	}))
	defer upstream.Close()
	boardID := app.workspace.Read().Data.BoardOrder[0]
	created, err := app.action(t.Context(), ActionDescriptor{Name: "liveCard.create", Kind: "mutation"}, Object{"boardId": boardID, "feedId": rssFeedID, "patch": Object{"params": Object{"url": upstream.URL}}})
	if err != nil {
		t.Fatal(err)
	}
	cardID := text(object(created)["cardId"])
	card := app.workspace.Read().Data.LiveCards[cardID]
	collector := newCollector(app)
	collect := func() *collectionPolicy {
		key := collector.key(card)
		collector.active[key] = true
		collector.workers.Add(1)
		collector.collect(scopedCard{ID: cardID, Card: card}, key, nil)
		return collector.policies[collector.key(card)]
	}
	fresh := collect()
	if fresh == nil || fresh.Last == nil || fresh.Next <= now() || fresh.Outcome == nil || *fresh.Outcome != "fresh" {
		t.Fatalf("Successful collection did not schedule its next run: %+v", fresh)
	}
	if fresh.Last.Fetched <= 0 || len(fresh.Last.Items) != 1 || len(collector.bindings) != 1 {
		t.Fatalf("Collector lost internal load identity: %+v", fresh)
	}
	cached := collect()
	if cached == nil || cached.Next <= now() || cached.Outcome == nil || *cached.Outcome != "cached" {
		t.Fatalf("Protected collection did not delay its next run: %+v", cached)
	}
	if requests.Load() != 1 {
		t.Fatalf("Protected collection fetched upstream %d times", requests.Load())
	}
	view, err := app.readCard(t.Context(), cardID)
	if err != nil || view["content"] == nil || view["snapshot"] != nil {
		t.Fatalf("Collection did not preserve the public presentation contract: %v, %s", err, raw(view))
	}
}

func TestCollectorSchedulesBuiltinRSSFromTick(t *testing.T) {
	app := builtinRSSTestServer(t)
	var requests atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		fmt.Fprint(w, `<rss><channel><item><title>Post</title><link>https://example.test/post</link></item></channel></rss>`)
	}))
	defer upstream.Close()
	boardID := app.workspace.Read().Data.BoardOrder[0]
	created, err := app.action(t.Context(), ActionDescriptor{Name: "liveCard.create", Kind: "mutation"}, Object{"boardId": boardID, "feedId": rssFeedID, "patch": Object{"params": Object{"url": upstream.URL}}})
	if err != nil {
		t.Fatal(err)
	}
	collector := newCollector(app)
	collector.tick()
	collector.workers.Wait()
	if requests.Load() != 1 {
		t.Fatalf("RSS tick performed %d upstream requests", requests.Load())
	}
	view, err := app.readCard(t.Context(), text(object(created)["cardId"]))
	if err != nil || view["content"] == nil {
		t.Fatalf("Scheduled RSS has no saved content: %v %s", err, raw(view))
	}
}

func TestCollectorPausesAuthoredFeedsUntilBrowserReconnects(t *testing.T) {
	app := browserTestApp(t)
	source := filepath.Join(app.Config.Sources, "local")
	if err := os.MkdirAll(source, 0700); err != nil {
		t.Fatal(err)
	}
	if err := writePrivate(filepath.Join(source, "source.json"), Object{
		"title": "Local", "color": "slate", "feeds": []any{
			Object{"id": "feed", "network": testNetwork("https://example.test", networkExtensionFetch), "loader": Object{"type": "custom", "load": "./loaders.js#loadFeed"}},
		},
	}); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(source, "loaders.js"), []byte(`export async function loadFeed() {
		return {items: [{url: "https://example.test/post", title: "Example"}]};
	}`), 0600); err != nil {
		t.Fatal(err)
	}
	if err := app.catalog.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	events, cancel := app.Subscribe()
	defer cancel()
	boardID := app.workspace.Read().Data.BoardOrder[0]
	created, err := app.action(t.Context(), ActionDescriptor{Name: "liveCard.create", Kind: "mutation"},
		Object{"boardId": boardID, "feedId": "local:feed"})
	if err != nil {
		t.Fatal(err)
	}
	cardID := text(object(created)["cardId"])
	expectPaused := func() {
		t.Helper()
		status, err := app.collection.Status(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		streams := array(object(status)["streams"])
		if len(streams) != 1 || text(object(streams[0])["activity"]) != "paused" {
			t.Fatalf("Expected the authored stream to be paused: %s", raw(status))
		}
	}
	app.collection.tick()
	expectPaused()
	state, err := app.readCard(t.Context(), cardID)
	if err != nil || state["content"] != nil {
		t.Fatalf("Offline collection populated the card: %s, %v", raw(state), err)
	}

	connectTestBrowser(t, app, "collection-browser", func(context.Context, string, Object) (any, error) {
		return nil, nil
	})
	deadline := time.After(3 * time.Second)
	for {
		select {
		case event := <-events:
			if event.Name != "liveCard.changed" || text(object(event.Payload)["cardId"]) != cardID {
				continue
			}
		case <-deadline:
			t.Fatal("Collection did not resume after the browser connected")
		}
		break
	}
	app.browsers.Capture("").client.peer.Close()
	expectPaused()
}

func TestCollectorResolvesNativeFeedAndCollectsWithoutBrowser(t *testing.T) {
	app := browserTestApp(t)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `<rss><channel><item><title>Post</title><link>https://example.test/post</link></item></channel></rss>`)
	}))
	defer upstream.Close()
	source := filepath.Join(app.Config.Sources, "native")
	if err := os.MkdirAll(source, 0700); err != nil {
		t.Fatal(err)
	}
	if err := writePrivate(filepath.Join(source, "source.json"), Object{
		"title": "Native", "color": "slate",
		"snippets": Object{"local": Object{"network": testNetwork(upstream.URL, networkDirect), "loader": Object{"type": "rss", "url": upstream.URL}}},
		"feeds":    []any{Object{"id": "feed", "use": []string{"local"}}},
	}); err != nil {
		t.Fatal(err)
	}
	if err := app.catalog.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	if _, pending := app.readFeed("native:feed"); !pending {
		t.Fatal("Expected a Source that has not yet been resolved")
	}
	events, cancel := app.Subscribe()
	defer cancel()
	// Restore a persisted card without resolving its Feed via the create RPC.
	if _, err := app.workspace.Mutate(t.Context(), func(state *State) (any, error) {
		boardID := state.Data.BoardOrder[0]
		board := state.Data.Boards[boardID]
		board.Now.LiveCards = append(board.Now.LiveCards, "native-card")
		state.Data.Boards[boardID] = board
		state.Data.LiveCards["native-card"] = Card{
			FeedID: "native:feed", HistoryScopeID: "native-card", Source: Object{"title": "Native", "color": "slate"}, Patch: Object{}, CreatedAt: now(),
		}
		return nil, nil
	}); err != nil {
		t.Fatal(err)
	}
	app.collection.tick()
	deadline := time.After(5 * time.Second)
	for {
		select {
		case event := <-events:
			if event.Name == "liveCard.changed" && text(object(event.Payload)["cardId"]) == "native-card" {
				view, err := app.readCard(t.Context(), "native-card")
				if err != nil || view["content"] == nil {
					t.Fatalf("Native collection did not save content: %v %s", err, raw(view))
				}
				return
			}
		case <-deadline:
			status, _ := app.collection.Status(t.Context())
			t.Fatalf("Offline collection did not complete: %s", raw(status))
		}
	}
}

func TestCollectorPrunesOrphanPoliciesAndBindings(t *testing.T) {
	app := builtinRSSTestServer(t)
	collector := newCollector(app)
	collector.bindings["deleted-request"] = "deleted-stream"
	collector.policies["deleted-stream"] = newPolicy()
	collector.probes["deleted-card"] = now()
	collector.dirty = true
	collector.save()
	collector.groups()
	collector.save()
	if len(collector.bindings) != 0 || len(collector.policies) != 0 || len(collector.probes) != 0 {
		t.Fatal("Orphan collection state was retained")
	}
	for _, table := range []string{"collection_policies", "collection_bindings"} {
		var count int
		if err := app.database.history.QueryRow("SELECT count(*) FROM " + table).Scan(&count); err != nil || count != 0 {
			t.Fatalf("Orphans remain in %s: %d %v", table, count, err)
		}
	}
}

func TestCollectorDelaysMissingDefinition(t *testing.T) {
	app := builtinRSSTestServer(t)
	card := Card{FeedID: "missing:feed", HistoryScopeID: "history", Source: Object{"title": "Missing", "color": "blue"}, Patch: Object{}, CreatedAt: now()}
	if _, err := app.workspace.Mutate(t.Context(), func(state *State) (any, error) {
		boardID := state.Data.BoardOrder[0]
		board := state.Data.Boards[boardID]
		board.Now.LiveCards = append(board.Now.LiveCards, "card")
		state.Data.Boards[boardID] = board
		state.Data.LiveCards["card"] = card
		return nil, nil
	}); err != nil {
		t.Fatal(err)
	}
	collector := newCollector(app)
	key := collector.key(card)
	collector.active[key] = true
	collector.workers.Add(1)
	collector.collect(scopedCard{ID: "card", Card: card}, key, nil)
	policy := collector.policies[key]
	if policy == nil || policy.Next <= now() {
		t.Fatalf("Missing definition would immediately rerun: %+v", policy)
	}
}

func TestCollectorNotifiesOnceUntilRecovery(t *testing.T) {
	app := builtinRSSTestServer(t)
	app.logs = &logger{level: "off"}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "Unavailable", http.StatusServiceUnavailable)
	}))
	defer upstream.Close()
	boardID := app.workspace.Read().Data.BoardOrder[0]
	created, err := app.action(t.Context(), ActionDescriptor{Name: "liveCard.create", Kind: "mutation"}, Object{"boardId": boardID, "feedId": rssFeedID, "patch": Object{"params": Object{"url": upstream.URL}}})
	if err != nil {
		t.Fatal(err)
	}
	id := text(object(created)["cardId"])
	card := app.workspace.Read().Data.LiveCards[id]
	events, cancel := app.Subscribe()
	defer cancel()
	failures := func() int {
		count := 0
		for {
			select {
			case event := <-events:
				if event.Name == "collection.failed" {
					count++
					if text(object(event.Payload)["cardId"]) != id {
						t.Fatal("Failure lost card identity")
					}
				}
			default:
				return count
			}
		}
	}
	// Explicit refreshes must never send automatic-failure events.
	app.refreshCard(t.Context(), id)
	if failures() != 0 {
		t.Fatal("Manual refresh emitted automatic failure")
	}
	collector := newCollector(app)
	key := collector.key(card)
	collect := func() {
		collector.workers.Add(1)
		collector.collect(scopedCard{ID: id, Card: card}, key, nil)
	}
	collect()
	if failures() != 1 {
		t.Fatal("First automatic failure did not notify")
	}
	collect()
	if failures() != 0 {
		t.Fatal("Retry repeated the failure notification")
	}
	// A successful/cached observation resets the failure episode.
	collector.policies[key].cached()
	collect()
	if failures() != 1 {
		t.Fatal("Failure after recovery did not notify")
	}
}

func TestBoardCollectionSettings(t *testing.T) {
	app := builtinRSSTestServer(t)
	var requests atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		fmt.Fprint(w, `<rss><channel><title>Example</title><item><title>Post</title><link>https://example.com/post</link></item></channel></rss>`)
	}))
	defer upstream.Close()
	boardID := app.workspace.Read().Data.BoardOrder[0]
	action := func(name string, input Object) Object {
		t.Helper()
		result, err := app.action(t.Context(), ActionDescriptor{Name: name, Kind: "mutation"}, input)
		if err != nil {
			t.Fatal(err)
		}
		return object(result)
	}
	update := func(boardID string, enabled bool, interval int64) {
		t.Helper()
		action("board.update", Object{"boardId": boardID, "autoCollection": Object{"enabled": enabled, "intervalMs": interval}})
	}
	createCard := func(boardID string) string {
		return text(action("liveCard.create", Object{"boardId": boardID, "feedId": rssFeedID, "patch": Object{"params": Object{"url": upstream.URL}}})["cardId"])
	}
	cardID := createCard(boardID)
	update(boardID, false, 1800000)
	collector := newCollector(app)
	collector.tick()
	collector.workers.Wait()
	if requests.Load() != 0 {
		t.Fatal("Disabled Board collected automatically")
	}
	// Manual loading remains available, including a Board with no saved content.
	if _, err := app.loadCard(t.Context(), cardID); err != nil {
		t.Fatal(err)
	}
	if requests.Load() != 1 {
		t.Fatal("Disabled Board prevented manual collection")
	}
	update(boardID, true, 1800000)
	collector.tick()
	collector.workers.Wait()
	card := app.workspace.Read().Data.LiveCards[cardID]
	policy := collector.policies[collector.key(card)]
	if policy == nil || policy.Interval != 1800000 {
		t.Fatalf("Board interval was not applied: %+v", policy)
	}
	// A second Board shares this stream, but only enabled Boards contribute demand.
	secondID := text(action("board.create", Object{"name": "Second"})["boardId"])
	createCard(secondID)
	update(secondID, true, 120000)
	collector.tick()
	collector.workers.Wait()
	collector.mu.Lock()
	groups := collector.groups()
	for _, cards := range groups {
		if interval := collector.interval(cards); interval != 120000 {
			t.Fatalf("Shared interval = %d", interval)
		}
	}
	collector.mu.Unlock()
	update(secondID, false, 120000)
	collector.mu.Lock()
	for _, cards := range collector.groups() {
		if interval := collector.interval(cards); interval != 1800000 {
			t.Fatalf("Disabled Board affected shared interval: %d", interval)
		}
	}
	collector.mu.Unlock()
	update(boardID, false, 1800000)
	status, err := collector.Status(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	for _, stream := range array(object(status)["streams"]) {
		if text(object(stream)["activity"]) != "paused" {
			t.Fatalf("Disabled stream was not paused: %s", raw(stream))
		}
	}
	data := app.workspace.Read().Data
	board := data.Boards[boardID]
	board.AutoCollection = &BoardAutoCollection{Enabled: true, IntervalMs: 1}
	data.Boards[boardID] = board
	if err := validateData(data); err == nil {
		t.Fatal("Application replacement accepted an invalid interval")
	}
}

func TestCollectionIntervalChangesRescheduleFreshPolicy(t *testing.T) {
	c := &collector{}
	p := newPolicy()
	p.Attempt = pointer(now())
	p.Outcome = pointer("fresh")
	c.configurePolicy(p, 3600000)
	if p.Next != *p.Attempt+3600000 {
		t.Fatal("Longer interval did not postpone collection")
	}
	c.configurePolicy(p, 60000)
	if p.Next != *p.Attempt+60000 {
		t.Fatal("Shorter interval did not advance collection")
	}
	p.observe(Load{FetchedAt: now(), Params: Object{}, Result: FeedResult{Feed: Object{"id": "test", "version": 1}}})
	if p.Next < now()+59000 || p.Next > now()+61000 {
		t.Fatal("Successful collection reset the Board interval")
	}
}

func BenchmarkCollectorIdle500(b *testing.B) {
	workspace := &Workspace{}
	board := Board{}
	cards := map[string]Card{}
	for i := range 500 {
		id := fmt.Sprint(i)
		board.Now.LiveCards = append(board.Now.LiveCards, id)
		cards[id] = Card{FeedID: rssFeedID, HistoryScopeID: id, Patch: Object{"params": Object{"url": "https://example.test/" + id}}}
	}
	workspace.state.Data = ApplicationData{BoardOrder: []string{"board"}, Boards: map[string]Board{"board": board}, LiveCards: cards}
	c := newCollector(&Server{workspace: workspace})
	c.nextMaintenance, c.nextRetention = now()+dayMillis, now()+dayMillis
	for key := range c.groups() {
		c.policies[key] = &collectionPolicy{Next: now() + dayMillis, Interval: defaultCollectionInterval}
	}
	b.ReportAllocs()
	for b.Loop() {
		c.tick()
	}
}

func TestMinuteCollectionDoesNotReuseOlderForegroundCache(t *testing.T) {
	app := builtinRSSTestServer(t)
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprintf(w, "<rss><channel><item><title>Post %d</title><link>https://example.test</link></item></channel></rss>", calls.Add(1))
	}))
	defer server.Close()
	board := app.workspace.Read().Data.BoardOrder[0]
	mutate := func(name string, input Object) Object {
		t.Helper()
		result, err := app.action(t.Context(), ActionDescriptor{Name: name, Kind: "mutation"}, input)
		if err != nil {
			t.Fatal(err)
		}
		return object(result)
	}
	mutate("board.update", Object{"boardId": board, "autoCollection": Object{"enabled": true, "intervalMs": 60000}})
	params := Object{"url": server.URL}
	mutate("liveCard.create", Object{"boardId": board, "feedId": rssFeedID, "patch": Object{"params": params}})
	if _, err := app.loadFeed(t.Context(), rssFeedID, params, "", nil); err != nil {
		t.Fatal(err)
	}
	// Age the cached observation without sleeping or changing its SQLite expiry.
	if _, err := app.database.cache.Exec("UPDATE cache_entries SET value_json=json_set(value_json,'$.load.fetchedAt',?) WHERE namespace='app-feed'", now()-61000); err != nil {
		t.Fatal(err)
	}
	if load, err := app.loadFeed(t.Context(), rssFeedID, params, "", nil); err != nil || !load.FetchProtected {
		t.Fatalf("Foreground reuse changed: %v", err)
	}
	c := newCollector(app)
	c.tick()
	c.workers.Wait()
	if calls.Load() != 2 {
		t.Fatalf("Expected a fresh automatic request, got %d total", calls.Load())
	}
	c.save()
	if delay := c.tick(); delay < 50*time.Second || delay > time.Minute {
		t.Fatalf("Unexpected idle timer %v", delay)
	}
	for _, p := range c.policies {
		p.Next = now() + 3000
	}
	if delay := c.tick(); delay < 2*time.Second || delay > 3*time.Second {
		t.Fatalf("Missed earlier deadline: %v", delay)
	}
}

func TestCachedCollectionSchedulesRemainingFreshness(t *testing.T) {
	p := newPolicy()
	fetched := now() - 45000
	p.observe(Load{FetchedAt: fetched, FetchProtected: true})
	if p.Next != fetched+60000 {
		t.Fatal("A cache hit started another full minute of waiting")
	}
}
