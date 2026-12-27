package server

import (
	"database/sql"
	"errors"
	"testing"

	"github.com/MoeForge/moego/json"
)

func historyReadItem(id, title string) json.RawMessage {
	return raw(Object{"id": id, "url": "https://example.test/" + id, "title": []any{title}})
}

func retainHistoryRankings(t *testing.T, d *Database, samples ...[]json.RawMessage) *Dataset {
	t.Helper()
	feed := Object{"id": "test:ranking", "version": 1, "metadata": Object{"type": "ranking"}}
	for i, items := range samples {
		load := Load{FetchedAt: int64(i + 1), Params: Object{}, Result: FeedResult{Feed: feed, Items: items}}
		if _, err := d.Retain("scope", load); err != nil {
			t.Fatal(err)
		}
	}
	dataset, err := scanDataset(d.history.QueryRow("SELECT " + datasetColumns + " FROM history_datasets"))
	if err != nil {
		t.Fatal(err)
	}
	return &dataset
}

func TestHistoryCountsMatchEachContentOncePerPage(t *testing.T) {
	d := builtinRSSTestServer(t).database
	a, b := historyReadItem("a", "A"), historyReadItem("b", "B")
	first := []json.RawMessage{a, b, a}
	retainHistoryRankings(t, d, first, []json.RawMessage{b, a}, first)
	tx, err := d.history.BeginTx(t.Context(), &sql.TxOptions{ReadOnly: true})
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	ids := make([]int64, 3)
	items := []any{Object{}, Object{}, Object{}}
	for i := range ids {
		if err := tx.QueryRow("SELECT snapshot_id FROM history_observations WHERE observed_at=?", i+1).Scan(&ids[i]); err != nil {
			t.Fatal(err)
		}
	}
	calls := 0
	err = filterObservationCounts(t.Context(), tx, items, ids, func(item Object) bool {
		calls++
		return item["id"] == "b"
	})
	if err != nil || calls != 2 {
		t.Fatalf("matched %d contents: %v", calls, err)
	}
	for i, want := range []int{2, 1, 2} {
		if got := object(items[i])["itemCount"]; got != want {
			t.Fatalf("observation %d counted %v, want %d", i+1, got, want)
		}
	}
}

func TestHistoryCompareFirstVisibleOccurrence(t *testing.T) {
	d := builtinRSSTestServer(t).database
	a, b, c := historyReadItem("a", "A"), historyReadItem("b", "B"), historyReadItem("c", "C")
	hidden, duplicate := historyReadItem("a", "hidden"), historyReadItem("a", "other")
	dataset := retainHistoryRankings(t, d, []json.RawMessage{hidden, a, duplicate, b, b}, []json.RawMessage{a, duplicate, c, c})
	block := func(item Object) bool { return feedText(item["title"]) == "hidden" }
	for _, at := range []int64{1, 2} {
		result, err := d.compare(t.Context(), dataset, 1, at, block)
		if err != nil {
			t.Fatal(err)
		}
		diff := object(result["diff"])
		want := int(at - 1)
		if len(array(diff["added"])) != want || len(array(diff["missing"])) != want || len(array(diff["moved"])) != want || len(array(diff["updated"])) != 0 {
			t.Fatal(string(raw(diff)))
		}
		if at == 2 {
			move := object(array(diff["moved"])[0])
			if move["beforePosition"] != 2 || move["afterPosition"] != 1 || object(array(diff["missing"])[0])["position"] != 4 || object(array(diff["added"])[0])["position"] != 3 {
				t.Fatal(string(raw(diff)))
			}
		}
	}
}

func TestHistoryComparePinsBothObservationsAcrossPruning(t *testing.T) {
	d := builtinRSSTestServer(t).database
	ctx := t.Context()
	dataset := retainHistoryRankings(t, d, []json.RawMessage{historyReadItem("a", "A")}, []json.RawMessage{historyReadItem("b", "B")})
	pruned := false
	result, err := d.compare(ctx, dataset, 1, 2, func(item Object) bool {
		if item["id"] == "a" {
			if err := d.transactionContext(ctx, func(tx *sql.Tx) error {
				_, err := pruneHistory(ctx, tx, []historyFilter{{start: 2, cutoff: 3}})
				return err
			}); err != nil {
				t.Fatal(err)
			}
			pruned = true
		}
		return false
	})
	if err != nil || !pruned || len(array(object(result["diff"])["added"])) != 1 {
		t.Fatalf("compare: %s %v", raw(result), err)
	}
	next, err := d.observation(ctx, dataset, 2, nil)
	if err != nil || next["observation"] != nil {
		t.Fatalf("pruned observation still available: %s %v", raw(next), err)
	}
}

func TestHistoryExportDecodesOnlyRequestedObservations(t *testing.T) {
	s := builtinRSSTestServer(t)
	s.ready = make(chan struct{})
	close(s.ready)
	dataset := retainHistoryRankings(t, s.database,
		[]json.RawMessage{historyReadItem("a", "hide"), historyReadItem("b", "visible")},
		[]json.RawMessage{historyReadItem("c", "unread")})
	setNewsRules(t, s, Object{"scope": "all", "field": "title", "text": "hide"})
	// The later observation cannot be decoded. Stopping after the first must
	// still work, and the pull consumer must hold no read transaction.
	if _, err := s.database.history.Exec("UPDATE history_contents SET payload=x'' WHERE observed_id='c'"); err != nil {
		t.Fatal(err)
	}
	stop := errors.New("stop after one")
	err := s.SDK(t.Context(), Object{"version": 1, "method": "history.export", "datasetId": dataset.ID}, func(value any) error {
		items := array(object(value)["items"])
		if len(items) != 1 || object(items[0])["position"] != 2 || s.database.history.Stats().InUse != 0 {
			t.Fatalf("unexpected exported observation or pinned reader: %s", raw(value))
		}
		return stop
	})
	if !errors.Is(err, stop) {
		t.Fatalf("unexpected export error: %v", err)
	}
}
