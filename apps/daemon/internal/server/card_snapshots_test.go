package server

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
	"github.com/liustack/sqlite"
)

func TestRefreshCommitsObservationAndProjectionTogether(t *testing.T) {
	app := builtinRSSTestServer(t)
	var sequence atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintf(w, "<rss><channel><item><title>story-%d</title><link>https://example.test/article</link></item></channel></rss>", sequence.Add(1))
	}))
	defer upstream.Close()
	ctx := t.Context()
	board := app.workspace.Read().Data.BoardOrder[0]
	created, err := app.Action(ctx, "liveCard.create", Object{"boardId": board, "feedId": rssFeedID, "patch": Object{"params": Object{"url": upstream.URL}}})
	if err != nil {
		t.Fatal(err)
	}
	id := text(object(created)["cardId"])
	first, _, err := app.refreshCard(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	// The fixture bypasses the normal 70-second shared-load cache. Give the
	// second collection a distinct millisecond so it takes the observation INSERT.
	time.Sleep(time.Until(time.UnixMilli(first.FetchedAt + 1)))
	if _, err = app.database.cache.Exec("DELETE FROM cache_entries WHERE namespace='app-feed'"); err != nil {
		t.Fatal(err)
	}
	events, cancel := app.Subscribe()
	defer cancel()
	expect := func(story string, count int) {
		t.Helper()
		state, err := app.readCard(ctx, id)
		if err != nil || !strings.Contains(string(raw(state.Content)), story) {
			t.Fatalf("card = %s, %v", raw(state), err)
		}
		var observed int
		if err := app.database.history.QueryRow("SELECT count(*) FROM history_observations").Scan(&observed); err != nil || observed != count {
			t.Fatalf("observations = %d, %v", observed, err)
		}
	}
	for _, table := range []string{"history_observations", "card_snapshots"} {
		if _, err := app.database.history.Exec("CREATE TRIGGER write_failure BEFORE INSERT ON " + table + " BEGIN SELECT RAISE(FAIL,'fixture write failure'); END"); err != nil {
			t.Fatal(err)
		}
		if _, _, err := app.refreshCard(ctx, id); err == nil || !strings.Contains(err.Error(), "fixture write failure") {
			t.Fatalf("%s refresh error = %v", table, err)
		}
		expect("story-1", 1)
		select {
		case event := <-events:
			t.Fatalf("failed commit published %s", event.Name)
		default:
		}
		if _, err := app.database.history.Exec("DROP TRIGGER write_failure"); err != nil {
			t.Fatal(err)
		}
	}
	if _, _, err = app.refreshCard(ctx, id); err != nil {
		t.Fatal(err)
	}
	expect("story-2", 2)
	select {
	case event := <-events:
		if event.Name != "liveCard.changed" {
			t.Fatal(event.Name)
		}
	default:
		t.Fatal("missing committed card event")
	}
	if _, _, err = app.refreshCard(ctx, id); err != nil {
		t.Fatal(err)
	}
	expect("story-2", 2)
}

func TestLiveCardRejectsInvalidDefaultsBeforePublishing(t *testing.T) {
	app := builtinRSSTestServer(t)
	board := app.workspace.Read().Data.BoardOrder[0]
	created, err := app.Action(t.Context(), "liveCard.create", Object{
		"boardId": board, "feedId": rssFeedID, "patch": Object{},
	})
	if err != nil {
		t.Fatal(err)
	}
	id := text(object(created)["cardId"])
	// Reject corrupt defaults at the replacement boundary, before an
	// invalid card can reach a refresh or a state subscriber.
	before := app.workspace.Read()
	data := clone(before.Data)
	card := data.LiveCards[id]
	card.Metadata = Object{"info": false}
	data.LiveCards[id] = card
	events, cancel := app.Subscribe()
	defer cancel()
	if _, err := app.Action(t.Context(), "application.replace", jsonValue(data)); err == nil || !strings.Contains(err.Error(), "/metadata/info") {
		t.Fatalf("missing contract failure: %v", err)
	}
	if canonical(app.workspace.Read()) != canonical(before) {
		t.Fatal("invalid metadata changed the workspace")
	}
	var count int
	if err := app.database.history.QueryRow("SELECT count(*) FROM card_snapshots").Scan(&count); err != nil || count != 0 {
		t.Fatalf("invalid card was committed: %d, %v", count, err)
	}
	select {
	case event := <-events:
		t.Fatalf("invalid card was published as %s", event.Name)
	default:
	}
}

func TestLiveCardStoredItemBoundary(t *testing.T) {
	app := builtinRSSTestServer(t)
	ctx := t.Context()
	card := Card{FeedID: "example:feed", HistoryScopeID: "scope", Patch: Object{}}
	feed := Object{"id": card.FeedID, "version": 1, "source": Object{"title": "News", "color": "blue"}}
	app.catalog.feeds = map[string]Object{card.FeedID: feed}
	app.workspace.state.Data.LiveCards["card"] = card
	commit := func(at int64, kind string) error {
		load := Load{FetchedAt: at, LoadedAt: at, Params: Object{}, Result: FeedResult{
			Feed: feed, Metadata: Object{"type": kind}, Items: timelineItems(int(at), int(at)),
		}}
		_, _, err := app.commitCardLoad(ctx, "card", card, &feedExecution{feed: feed}, nil, load)
		return err
	}
	if err := commit(2, "timeline"); err != nil {
		t.Fatal(err)
	}
	// A summary must never decode the item array, even on a cold read.
	summaries, err := app.Action(ctx, "liveCard.readSummaries", Object{"cardIds": []any{"card"}})
	if err != nil {
		t.Fatal(err)
	}
	if err := validateOutput("liveCard.readSummaries", jsonValueForSchema(summaries)); err != nil {
		t.Fatal(err)
	}
	state, err := app.readCard(ctx, "card")
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"liveCard.readSnapshot", "liveCard.load"} {
		if err := validateOutput(name, jsonValue(state)); err != nil {
			t.Fatal(err)
		}
	}
	setNewsRules(t, app, Object{"scope": "all", "field": "title", "text": "Post"})
	if _, err := app.database.history.ExecContext(ctx, `UPDATE card_snapshots SET snapshot_json=json_set(snapshot_json,'$.result.items[0].title','Post')`); err != nil {
		t.Fatal(err)
	}
	if _, err := app.Action(ctx, "liveCard.readSnapshot", Object{"cardId": "card"}); err == nil || !strings.Contains(err.Error(), "items[0]") {
		t.Fatalf("corrupted article reached the output filter: %v", err)
	}
	if _, err := app.cardSummaries(ctx, []string{"card"}); err != nil {
		t.Fatalf("corrupt body made the summary unavailable: %v", err)
	}
	if err := commit(1, "list"); err == nil || !strings.Contains(err.Error(), "items[0]") {
		t.Fatalf("reused corrupt snapshot: %v", err)
	}
	if err := commit(3, "timeline"); err != nil {
		t.Fatal(err)
	}
	if state, err := app.readCard(ctx, "card"); err != nil || state.Content.FetchedAt != 3 || len(state.Content.Items) != 1 || feedText(object(state.Content.Items[0].Value)["title"]) != "3" {
		t.Fatalf("timeline failed to recover: %v, %s", err, raw(state))
	}
	if _, err := app.database.history.ExecContext(ctx, `UPDATE card_snapshots SET snapshot_json=json_set(snapshot_json,'$.result.metadata.title',42)`); err != nil {
		t.Fatal(err)
	}
	if _, err := app.cardSummaries(ctx, []string{"card"}); err == nil {
		t.Fatal("accepted invalid metadata from a stored snapshot")
	}
	// A newer list replaces all previous data and can recover the card.
	if err := commit(4, "list"); err != nil {
		t.Fatal(err)
	}
	if state, err := app.readCard(ctx, "card"); err != nil || state.Content.FetchedAt != 4 || len(state.Content.Items) != 1 {
		t.Fatalf("replacement failed: %v, %s", err, raw(state))
	}
}

func TestStandaloneCardSnapshots(t *testing.T) {
	ctx := t.Context()
	path := filepath.Join(t.TempDir(), "newsnext.history.db")
	db, err := openDatabase(path, false, true)
	if err != nil {
		t.Fatal(err)
	}
	card := Card{FeedID: "sample:feed", HistoryScopeID: "scope", CreatedAt: 10}
	cards := map[string]Card{"card": card}
	load := Load{Params: Object{}, FetchedAt: 1, LoadedAt: 1, Result: FeedResult{Feed: Object{"id": card.FeedID, "version": 1}, Items: []json.RawMessage{raw(Object{"url": "https://example.test/item", "title": []any{"Before"}})}}}
	check := func(d *Database, when int64) {
		t.Helper()
		for _, summary := range []bool{false, true} {
			snapshots, err := cardSnapshots(ctx, d.history, []string{"card"}, cards, summary)
			saved, ok := snapshots["card"]
			if err != nil || !ok || saved.FetchedAt != when || (!summary && len(saved.Result.Items) != 1) || (summary && len(saved.Result.Items) > 0) {
				t.Fatalf("summary=%t saved=%+v err=%v", summary, saved, err)
			}
		}
	}
	_, _, err = db.retainContext(ctx, card.HistoryScopeID, load, &cardProjection{id: "card", createdAt: card.CreatedAt, value: raw(cardSnapshot{Load: load})})
	if err != nil {
		t.Fatal(err)
	}
	check(db, 1)
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	// A detached read-only history file has no sibling cache or workspace.
	copyPath := filepath.Join(t.TempDir(), "copy.db")
	contents, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(copyPath, contents, 0600); err != nil {
		t.Fatal(err)
	}
	standalone, err := openDatabase(copyPath, true, false)
	if err != nil {
		t.Fatal(err)
	}
	defer standalone.Close()
	check(standalone, 1)
	cards["card"] = Card{FeedID: card.FeedID, HistoryScopeID: "replacement", CreatedAt: 11}
	saved, err := cardSnapshots(ctx, standalone.history, []string{"card"}, cards, false)
	if err != nil || len(saved) != 0 {
		t.Fatalf("replacement unexpectedly inherited projection: %v %v", saved, err)
	}
}

func TestDataChangedRecoveryUsesCommittedProjections(t *testing.T) {
	ctx := t.Context()
	app, _ := widgetTestServer(t, dataWidget(Object{"data_changed": Object{"cards": []any{"card"}}}))
	card := Card{FeedID: "sample:feed", HistoryScopeID: "scope", CreatedAt: 1, Patch: Object{}}
	app.workspace.state.Data.LiveCards["card"] = card
	app.workspace.state.Data.LiveCards["other"] = card
	boardID := app.workspace.state.Data.BoardOrder[0]
	board := app.workspace.state.Data.Boards[boardID]
	board.Now.LiveCards = []string{"card"}
	app.workspace.state.Data.Boards[boardID] = board
	pending := func(want int) {
		t.Helper()
		jobs, err := app.widgets.pendingDataChanges(ctx)
		if err != nil || len(jobs) != want {
			t.Fatalf("pending jobs=%v err=%v; want %d", jobs, err, want)
		}
	}
	commit := func(id string, at int64, title string, wantChanged bool) {
		t.Helper()
		load := Load{Params: Object{}, FetchedAt: at, LoadedAt: at, Result: FeedResult{Feed: Object{"id": card.FeedID, "version": 1}, Items: []json.RawMessage{raw(Object{"url": "https://example.test/item", "title": []any{title}})}}}
		if _, changed, err := app.database.retainContext(ctx, card.HistoryScopeID, load, &cardProjection{id: id, createdAt: card.CreatedAt, value: raw(cardSnapshot{Load: load})}); err != nil || changed != wantChanged {
			t.Fatalf("card %s at %d: changed=%t, err=%v", id, at, changed, err)
		}
	}
	refreshWidget := func() {
		t.Helper()
		if _, err := app.widgets.execute(ctx, widgetDataRequest{widgetID: "example", cardIDs: []string{"card"}, trigger: "data_changed"}); err != nil {
			t.Fatal(err)
		}
	}
	pending(0)
	commit("other", 1, "A", true)
	pending(0)
	refreshWidget()
	// The watched card publishes its first projection after the Widget has
	// already seen the other card's copy of this exact historical observation.
	commit("card", 1, "A", true)
	pending(1)
	refreshWidget()
	pending(0)
	commit("other", 2, "A", false)
	commit("card", 2, "A", false)
	pending(0)
	commit("other", 3, "B", true)
	commit("card", 3, "B", true)
	pending(1)
	delete(app.workspace.state.Data.LiveCards, "card")
	delete(app.workspace.state.Data.LiveCards, "other")
	if err := app.maintainCache(ctx); err != nil {
		t.Fatal(err)
	}
	rows, err := app.database.cardProjectionVersions(ctx)
	if err != nil || len(rows) != 0 {
		t.Fatalf("orphaned projections: %v %v", rows, err)
	}
	var count int
	if err := app.database.history.QueryRow("SELECT count(*) FROM history_observations").Scan(&count); err != nil || count != 3 {
		t.Fatalf("history after cleanup: %d, %v", count, err)
	}
}

func TestCardReadDuringSlowSummaries(t *testing.T) {
	app := builtinRSSTestServer(t)
	card := Card{FeedID: "example:feed", HistoryScopeID: "scope", Patch: Object{}}
	app.workspace.state.Data.LiveCards["card"] = card
	feed := Object{"id": card.FeedID, "version": 1, "source": Object{"title": "Example", "color": "blue"}}
	app.catalog.feeds = map[string]Object{card.FeedID: feed}
	commit := func(at int64) (*liveCardReadResult, error) {
		load := Load{FetchedAt: at, LoadedAt: at, Params: Object{}, Result: FeedResult{Feed: feed, Items: []json.RawMessage{}, Metadata: Object{"title": []any{fmt.Sprint(at)}}}}
		_, view, err := app.commitCardLoad(t.Context(), "card", card, &feedExecution{feed: feed}, nil, load)
		return view, err
	}
	if _, err := commit(1); err != nil {
		t.Fatal(err)
	}

	// Pause the first summary batch in SQLite. The same card in the second
	// batch must still describe the old view after a concurrent refresh.
	entered, release := make(chan struct{}), make(chan struct{})
	resume := sync.OnceFunc(func() { close(release) })
	pause := sync.OnceFunc(func() {
		close(entered)
		<-release
	})
	connector, err := sqlite.NewConnector(app.database.path, sqlite.WithFunction("json_remove", 2, func(args []driver.Value) (driver.Value, error) {
		pause()
		return args[0], nil
	}))
	if err != nil {
		t.Fatal(err)
	}
	if err := app.database.history.Close(); err != nil {
		t.Fatal(err)
	}
	app.database.history = sql.OpenDB(connector)
	var workers sync.WaitGroup
	defer workers.Wait()
	defer resume()
	type result struct {
		view Object
		err  error
	}
	summaries := make(chan result, 1)
	workers.Go(func() {
		ids := make([]string, 101)
		ids[0], ids[100] = "card", "card"
		value, err := app.cardSummaries(t.Context(), ids)
		if err == nil && len(value) != 2 {
			err = fmt.Errorf("unexpected summaries: %s", raw(value))
		}
		if err != nil {
			summaries <- result{nil, err}
			return
		}
		summaries <- result{jsonValue(value[1]), nil}
	})
	select {
	case <-entered:
	case res := <-summaries:
		t.Fatalf("summary returned before entering SQLite: %v", res.err)
	case <-time.After(3 * time.Second):
		t.Fatal("summary never reached SQLite")
	}
	visible := make(chan result, 3)
	workers.Go(func() {
		state, err := app.readCard(t.Context(), "card")
		visible <- result{jsonValue(state), err}
		state, err = commit(2)
		visible <- result{jsonValue(state), err}
		state, err = app.readCard(t.Context(), "card")
		visible <- result{jsonValue(state), err}
	})
	var revision float64
	for i, want := range []float64{1, 2, 2} {
		select {
		case res := <-visible:
			if res.err != nil || number(object(res.view["content"])["fetchedAt"]) != want || number(res.view["revision"]) <= revision {
				t.Fatalf("step %d: %v, %s", i, res.err, raw(res.view))
			}
			revision = number(res.view["revision"])
		case <-time.After(2 * time.Second):
			t.Fatalf("step %d waited for the summary batch", i)
		}
	}
	resume()
	before := <-summaries
	if before.err != nil || feedText(object(before.view["metadata"])["title"]) != "1" || number(before.view["revision"]) >= revision {
		t.Fatalf("inconsistent summary: %v, %s", before.err, raw(before.view))
	}
}

// Pause a real write on either side of SQLite's COMMIT, while database/sql
// still holds the connection. Read transactions must pass through unchanged.
type commitPauseConnector struct {
	driver.Connector
	pause func()
	after bool
}

type commitPauseConn struct {
	driver.Conn
	gate commitPauseConnector
}

type commitPauseTx struct {
	driver.Tx
	gate commitPauseConnector
}

func (c commitPauseConnector) Connect(ctx context.Context) (driver.Conn, error) {
	conn, err := c.Connector.Connect(ctx)
	if err != nil {
		return nil, err
	}
	return &commitPauseConn{conn, c}, nil
}

func (c *commitPauseConn) BeginTx(ctx context.Context, opts driver.TxOptions) (driver.Tx, error) {
	tx, err := c.Conn.(driver.ConnBeginTx).BeginTx(ctx, opts)
	if err != nil || opts.ReadOnly {
		return tx, err
	}
	return &commitPauseTx{tx, c.gate}, nil
}

func (tx *commitPauseTx) Commit() error {
	if !tx.gate.after {
		tx.gate.pause()
	}
	err := tx.Tx.Commit()
	if err == nil && tx.gate.after {
		tx.gate.pause()
	}
	return err
}

func TestCardReadsDuringHistoryWrite(t *testing.T) {
	for _, outcome := range []string{"commit", "cancel", "edit", "before-commit", "after-commit"} {
		t.Run(outcome, func(t *testing.T) { testCardReadsDuringHistoryWrite(t, outcome) })
	}
}

func testCardReadsDuringHistoryWrite(t *testing.T, outcome string) {
	app := builtinRSSTestServer(t)
	feed := Object{"id": "example:feed", "version": 1, "source": Object{"title": "Example", "color": "blue"}}
	app.catalog.feeds = map[string]Object{"example:feed": feed}
	card := Card{FeedID: "example:feed", HistoryScopeID: "scope", Patch: Object{}}
	execution := &feedExecution{feed: feed}
	load := func(at int64) Load {
		return Load{FetchedAt: at, LoadedAt: at, Params: Object{}, Result: FeedResult{Feed: feed,
			Metadata: Object{"title": []any{fmt.Sprint(at)}},
			Items:    []json.RawMessage{raw(Object{"url": "https://example.test/item", "title": []any{"Item"}})}}}
	}
	for _, id := range []string{"collecting", "other"} {
		app.workspace.state.Data.LiveCards[id] = card
		if _, _, err := app.commitCardLoad(t.Context(), id, card, execution, nil, load(1)); err != nil {
			t.Fatal(err)
		}
	}
	// Pause during retention, just before COMMIT, or while the driver is
	// finishing a committed write (e.g. an automatic WAL checkpoint).
	entered, release := make(chan struct{}), make(chan struct{})
	var workers sync.WaitGroup
	defer workers.Wait()
	resume := sync.OnceFunc(func() { close(release) })
	defer resume()
	pause := func() {
		close(entered)
		<-release
	}
	connector, err := sqlite.NewConnector(app.database.path, sqlite.WithFunction("pause_retention", 0, func([]driver.Value) (driver.Value, error) {
		pause()
		return nil, nil
	}))
	if err != nil {
		t.Fatal(err)
	}
	if err := app.database.history.Close(); err != nil {
		t.Fatal(err)
	}
	if outcome == "before-commit" || outcome == "after-commit" {
		app.database.history = sql.OpenDB(commitPauseConnector{connector, pause, outcome == "after-commit"})
	} else {
		app.database.history = sql.OpenDB(connector)
		if _, err := app.database.history.Exec("CREATE TRIGGER pause_observation AFTER INSERT ON history_observations BEGIN SELECT pause_retention(); END"); err != nil {
			t.Fatal(err)
		}
	}
	type result struct {
		view Object
		err  error
	}
	committed := make(chan result, 1)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	workers.Go(func() {
		_, state, err := app.commitCardLoad(ctx, "collecting", card, execution, nil, load(2))
		committed <- result{jsonValue(state), err}
	})
	select {
	case <-entered:
	case res := <-committed:
		t.Fatalf("writer finished before pause: %v", res.err)
	case <-time.After(3 * time.Second):
		t.Fatal("writer never reached history")
	}
	views := make(chan result, 1)
	workers.Go(func() {
		var revision float64
		want := map[string]int{"other": 1, "collecting": 1}
		if outcome == "after-commit" {
			want["collecting"] = 2
		}
		for _, id := range []string{"other", "collecting"} {
			state, err := app.readCard(t.Context(), id)
			if err != nil || state.Content.FetchedAt != int64(want[id]) || float64(state.Revision) <= revision {
				views <- result{nil, fmt.Errorf("reading committed card %s: %v, %s", id, err, raw(state))}
				return
			}
			revision = float64(state.Revision)
		}
		values, err := app.cardSummaries(t.Context(), []string{"collecting", "other"})
		summaries := values
		if err != nil || len(summaries) != 2 || float64(summaries[0].Revision) <= revision ||
			feedText(summaries[0].Metadata["title"]) != fmt.Sprint(want["collecting"]) ||
			feedText(summaries[1].Metadata["title"]) != "1" {
			views <- result{nil, fmt.Errorf("reading committed summaries: %v, %s", err, raw(values))}
			return
		}
		views <- result{jsonValue(summaries[0]), nil}
	})
	var before Object
	select {
	case res := <-views:
		if res.err != nil {
			t.Fatal(res.err)
		}
		before = res.view
	case <-time.After(2 * time.Second):
		t.Fatal("committed card reads were blocked by the history writer")
	}
	switch outcome {
	case "cancel":
		cancel()
	case "edit":
		app.workspace.mu.Lock()
		updated := card
		updated.Patch = Object{"params": Object{"changed": true}}
		app.workspace.state.Data.LiveCards["collecting"] = updated
		app.workspace.mu.Unlock()
	}
	resume()
	commit := <-committed
	if outcome == "cancel" || outcome == "edit" {
		if commit.err == nil || outcome == "cancel" && !errors.Is(commit.err, context.Canceled) {
			t.Fatalf("unexpected %s outcome: %v", outcome, commit.err)
		}
		var collectedAt int
		if err := app.database.history.QueryRow("SELECT max(observed_at) FROM history_observations").Scan(&collectedAt); err != nil || collectedAt != 1 {
			t.Fatalf("unfinished observation became visible: time=%d err=%v", collectedAt, err)
		}
		entries, err := cardSnapshots(t.Context(), app.database.history, []string{"collecting"}, map[string]Card{"collecting": card}, false)
		if err != nil || entries["collecting"].FetchedAt != 1 {
			t.Fatalf("unfinished projection became visible: %v, %v", entries, err)
		}
		return
	}
	after, err := app.readCard(t.Context(), "collecting")
	if commit.err != nil || err != nil || after.Content.FetchedAt != 2 || number(commit.view["revision"]) <= number(before["revision"]) || float64(after.Revision) <= number(commit.view["revision"]) {
		t.Fatalf("out of order: before=%s commit=%s (%v) after=%s (%v)", raw(before), raw(commit.view), commit.err, raw(after), err)
	}
}

func TestMaintenanceRechecksRestoredCardAfterWaitingForHistory(t *testing.T) {
	app := builtinRSSTestServer(t)
	db := app.database
	card := Card{FeedID: "example:feed", HistoryScopeID: "scope", CreatedAt: 1, Patch: Object{}}
	load := Load{Params: Object{}, FetchedAt: 1, LoadedAt: 1, Result: FeedResult{Feed: Object{"id": card.FeedID, "version": 1}}}
	if _, _, err := db.retainContext(t.Context(), card.HistoryScopeID, load, &cardProjection{id: "restored", createdAt: card.CreatedAt, value: raw(cardSnapshot{Load: load})}); err != nil {
		t.Fatal(err)
	}
	if _, err := db.cache.Exec("INSERT INTO cache_entries VALUES('expired','marker',0,0,'null')"); err != nil {
		t.Fatal(err)
	}
	// Keep the candidate orphan queued for history cleanup until the workspace
	// has restored its original incarnation.
	db.writeMu.Lock()
	release := sync.OnceFunc(db.writeMu.Unlock)
	defer release()
	done := make(chan error, 1)
	go func() { done <- app.maintainCache(t.Context()) }()
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	for {
		var count int
		if err := db.cache.QueryRowContext(ctx, "SELECT count(*) FROM cache_entries WHERE namespace='expired'").Scan(&count); err != nil {
			t.Fatal(err)
		}
		if count == 0 {
			break
		}
		time.Sleep(time.Millisecond)
	}
	restored := make(chan struct{})
	go func() {
		app.workspace.mu.Lock()
		app.workspace.state.Data.LiveCards["restored"] = card
		app.workspace.mu.Unlock()
		close(restored)
	}()
	select {
	case <-restored:
	case <-ctx.Done():
		release()
		<-done
		<-restored
		t.Fatal("maintenance held the workspace lock while waiting for history")
	}
	release()
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	versions, err := db.cardProjectionVersions(t.Context())
	if version, ok := versions["restored"]; err != nil || !ok || !version.matches(card) {
		t.Fatalf("restored card lost its committed projection: %v, %v", versions, err)
	}
}

func TestEmptyFeedMetadataSurvivesCacheReplay(t *testing.T) {
	app := builtinRSSTestServer(t)
	load := Load{Params: Object{}, FetchedAt: 42, LoadedAt: 42, Result: FeedResult{
		Feed: Object{"id": "example:feed", "version": 1}, Metadata: Object{},
		Items: []json.RawMessage{raw(Object{"url": "https://example.test/item", "title": []string{"Item"}})},
	}}
	for n, observation := range []Load{load, clone(load)} {
		retained, err := app.database.Retain("scope", observation)
		if err != nil || retained != (n == 0) {
			t.Fatalf("replay %d: retained=%t, err=%v", n, retained, err)
		}
	}
}

func TestSameTimestampRequiresMatchingCollection(t *testing.T) {
	app := builtinRSSTestServer(t)
	db := app.database
	ctx := t.Context()
	feed := Object{"id": "example:feed", "version": 1, "source": Object{"title": "Example", "color": "blue"}}
	app.catalog.feeds = map[string]Object{"example:feed": feed}
	card := Card{FeedID: "example:feed", HistoryScopeID: "scope", Patch: Object{}}
	app.workspace.state.Data.LiveCards["card"] = card
	execution := &feedExecution{feed: feed}
	original := Load{Params: Object{}, FetchedAt: 42, LoadedAt: 42, Result: FeedResult{Feed: feed, Metadata: Object{"type": "ranking"},
		Items: []json.RawMessage{json.RawMessage(`{"url":"https://example.test/a","title":["A"],"stats":{"score":1}}`), json.RawMessage(`{"url":"https://example.test/b","title":["B"]}`)}}}
	commit := func(load Load) error {
		_, _, err := app.commitCardLoad(ctx, "card", card, execution, nil, load)
		return err
	}
	if err := commit(original); err != nil {
		t.Fatal(err)
	}
	var originalRevision int64
	if err := db.history.QueryRow("SELECT change_revision FROM card_snapshots").Scan(&originalRevision); err != nil {
		t.Fatal(err)
	}
	changes := map[string]func(*Load){
		"content": func(l *Load) {
			l.Result.Items[1] = raw(Object{"url": "https://example.test/new", "title": []any{"New"}})
		},
		"metric": func(l *Load) {
			l.Result.Items[0] = raw(Object{"url": "https://example.test/a", "title": []any{"A"}, "stats": Object{"score": 2}})
		},
		"order":    func(l *Load) { l.Result.Items[0], l.Result.Items[1] = l.Result.Items[1], l.Result.Items[0] },
		"metadata": func(l *Load) { l.Result.Metadata["title"] = []any{"changed"} },
	}
	for name, change := range changes {
		t.Run(name, func(t *testing.T) {
			changed := clone(original)
			changed.LoadedAt++
			change(&changed)
			var failure *Error
			if err := commit(changed); !errors.As(err, &failure) || failure.Code != "ABORTED" {
				t.Fatalf("conflict returned %v", err)
			}
		})
	}
	verifyFastReuse := func(load Load) {
		t.Helper()
		if _, err := db.history.Exec("CREATE TRIGGER reject_rescan BEFORE INSERT ON history_search_items BEGIN SELECT RAISE(FAIL,'reprocessed a verified observation'); END"); err != nil {
			t.Fatal(err)
		}
		if err := commit(load); err != nil {
			t.Fatal(err)
		}
		if _, err := db.history.Exec("DROP TRIGGER reject_rescan"); err != nil {
			t.Fatal(err)
		}
	}
	verifyFastReuse(original)
	// Object property order can differ while item order, metrics and presentation still match.
	reencoded := clone(original)
	reencoded.Result.Items[0] = json.RawMessage(`{"stats":{"score":1},"title":["A"],"url":"https://example.test/a"}`)
	if err := commit(reencoded); err != nil {
		t.Fatal(err)
	}
	verifyFastReuse(reencoded)
	var observations, contents, searchItems, hashSize int
	var revision int64
	if err := db.history.QueryRow("SELECT (SELECT count(*) FROM history_observations),(SELECT count(*) FROM history_contents),(SELECT count(*) FROM history_search_items),length(o.input_hash),c.change_revision FROM card_snapshots c JOIN history_observations o ON o.id=c.observation_id").Scan(&observations, &contents, &searchItems, &hashSize, &revision); err != nil || observations != 1 || contents != 2 || searchItems != 2 || hashSize != 32 || revision != originalRevision {
		t.Fatalf("observations=%d contents=%d search=%d hash=%d revision=%d/%d err=%v", observations, contents, searchItems, hashSize, revision, originalRevision, err)
	}
	view, err := app.readCard(ctx, "card")
	if err != nil || canonical(view.Content.Items) != canonical([]FeedEntry{{1, original.Result.Items[0]}, {2, original.Result.Items[1]}}) || view.Metadata["type"] != "ranking" {
		t.Fatalf("conflict changed the card: %v %s", err, raw(view))
	}
}

func TestSupersededCollectionKeepsProjectionAndRevision(t *testing.T) {
	app := builtinRSSTestServer(t)
	feed := Object{"id": "example:feed", "version": 1, "source": Object{"title": "Example", "color": "blue"}}
	app.catalog.feeds = map[string]Object{"example:feed": feed}
	card := Card{FeedID: "example:feed", HistoryScopeID: "scope", Patch: Object{}}
	app.workspace.state.Data.LiveCards["card"] = card
	for index, at := range []int64{1, 3, 2, 1, 3} {
		// A stale result served from cache may have a later load timestamp.
		load := Load{FetchedAt: at, LoadedAt: int64(index + 10), Params: Object{}, Result: FeedResult{
			Feed: feed, Items: []json.RawMessage{raw(Object{"url": "https://example.test/item", "title": []any{fmt.Sprint(at)}})},
		}}
		_, _, err := app.commitCardLoad(t.Context(), "card", card, &feedExecution{feed: feed}, nil, load)
		if err != nil {
			t.Fatal(err)
		}
		if index == 0 {
			continue
		}
		var revision, displayed, observed int64
		err = app.database.history.QueryRow(`SELECT change_revision,json_extract(snapshot_json,'$.fetchedAt'),observed_at
			FROM card_snapshots JOIN history_observations ON history_observations.id=observation_id`).Scan(&revision, &displayed, &observed)
		if err != nil || revision != 2 || displayed != 3 || observed != 3 {
			t.Fatalf("after replay %d: revision=%d display=%d observation=%d err=%v", at, revision, displayed, observed, err)
		}
	}
	var count int
	if err := app.database.history.QueryRow("SELECT count(*) FROM history_observations").Scan(&count); err != nil || count != 3 {
		t.Fatalf("history after replay: count=%d err=%v", count, err)
	}
}

func TestRejectsOldHistorySchema(t *testing.T) {
	path := filepath.Join(t.TempDir(), "history.db")
	db, err := openDatabase(path, false, true)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.history.Exec("UPDATE schema_metadata SET version=version-1; DROP TABLE card_snapshots"); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	for _, readonly := range []bool{false, true} {
		db, err := openDatabase(path, readonly, false)
		if db != nil {
			db.Close()
		}
		if err == nil || !strings.Contains(err.Error(), fmt.Sprintf("Unsupported history schema version %d; expected %d", historySchemaVersion-1, historySchemaVersion)) {
			t.Fatalf("readonly=%t: wanted unsupported schema error, got %v", readonly, err)
		}
	}
}
