package server

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"sync/atomic"
	"testing"
)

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
		collector.collect(scopedCard{ID: cardID, Card: card}, key)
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
	if _, err := app.workspace.Mutate(func(state *State) (any, error) {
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
	collector.collect(scopedCard{ID: "card", Card: card}, key)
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
		collector.collect(scopedCard{ID: id, Card: card}, key)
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

func TestCollectorNotifiesOnceAcrossStreamsWhileBrowserIsOffline(t *testing.T) {
	app := browserTestApp(t)
	collector := app.collection
	events, cancel := app.Subscribe()
	defer cancel()

	first := scopedCard{ID: "first", Card: Card{FeedID: "source:first"}}
	second := scopedCard{ID: "second", Card: Card{FeedID: "source:second"}}
	type notification struct {
		cardID  string
		offline bool
	}
	expectFailures := func(want ...notification) {
		t.Helper()
		var got []notification
		for {
			select {
			case event := <-events:
				if event.Name == "collection.failed" {
					payload := object(event.Payload)
					got = append(got, notification{text(payload["cardId"]), boolean(payload["browserOffline"])})
				}
			default:
				if !slices.Equal(got, want) {
					t.Fatalf("Failure notifications = %v, want %v", got, want)
				}
				return
			}
		}
	}
	collector.notifyFailure(first, "BROWSER_NOT_SELECTED", true)
	collector.notifyFailure(second, "BROWSER_DISCONNECTED", true)
	collector.notifyFailure(first, "BROWSER_NOT_SELECTED", false)
	expectFailures(notification{first.ID, true})

	browser := connectTestBrowser(t, app, "collector", func(context.Context, string, Object) (any, error) {
		return nil, nil
	})
	collector.notifyFailure(first, "BROWSER_DISCONNECTED", true)
	expectFailures()
	app.browsers.disconnect(app.browsers.Capture().client)
	collector.notifyFailure(second, "BROWSER_DISCONNECTED", false)
	collector.notifyFailure(first, "BROWSER_DISCONNECTED", true)
	collector.notifyFailure(first, "BROWSER_REQUEST_FAILED", true)
	expectFailures(notification{second.ID, true}, notification{first.ID, false})
	browser.peer.Close()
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
