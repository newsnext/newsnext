package server

import (
	"fmt"
	"net/http"
	"net/http/httptest"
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
