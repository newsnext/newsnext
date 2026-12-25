package server

import (
	"context"
	"database/sql"
	"fmt"
	"maps"
	"time"
)

type cardReadView struct {
	tx       *sql.Tx
	revision int64
	retained map[string]cardSnapshot
}

func (s *Server) beginCardRead(ctx context.Context, ids []string) (*cardReadView, error) {
	tx, err := s.database.history.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, err
	}
	// BEGIN is deferred. Order the first SQLite read with revision publication,
	// then read the pinned WAL snapshot without holding up other cards.
	s.cardMu.Lock()
	defer s.cardMu.Unlock()
	var version int
	if err := tx.QueryRowContext(ctx, "SELECT version FROM schema_metadata WHERE id=1").Scan(&version); err != nil {
		tx.Rollback()
		return nil, err
	}
	view := &cardReadView{tx: tx, revision: s.nextCardRevision()}
	if len(s.readonlyCardLoads) > 0 {
		view.retained = make(map[string]cardSnapshot)
		for _, id := range ids {
			if saved, ok := s.readonlyCardLoads[id]; ok {
				view.retained[id] = saved
			}
		}
	}
	return view, nil
}

func (s *Server) cardSummaries(ctx context.Context, ids []string) (any, error) {
	view, err := s.beginCardRead(ctx, ids)
	if err != nil {
		return nil, err
	}
	defer view.tx.Rollback()
	data := s.workspace.readData()
	result := []any{}
	appendSummary := func(id string, snapshot *Load) error {
		card, ok := data.LiveCards[id]
		if !ok {
			return nil
		}
		definition, pending := s.readFeed(card.FeedID)
		retained, err := readonlyCardLoad(ctx, view.retained, id, card, definition)
		if err != nil {
			return err
		}
		if retained != nil && (snapshot == nil || retained.LoadedAt >= snapshot.LoadedAt) {
			snapshot = retained
		}
		summary, err := summarizeCard(ctx, id, card, definition, snapshot, view.revision)
		if err == nil {
			if pending {
				summary["definitionStatus"] = "pending"
			}
			result = append(result, summary)
		}
		return err
	}
	for offset := 0; offset < len(ids); offset += 100 {
		batch := ids[offset:min(offset+100, len(ids))]
		snapshots, err := cardSnapshots(ctx, view.tx, batch, data.LiveCards, true)
		if err != nil {
			return nil, err
		}
		for _, id := range batch {
			var load *Load
			if saved, ok := snapshots[id]; ok {
				load = &saved.Load
			}
			if err := appendSummary(id, load); err != nil {
				return nil, err
			}
		}
	}
	return result, ctx.Err()
}

func mergeFeedMetadata(defaults Object, incoming ...Object) Object {
	metadata := Object{}
	for key, value := range defaults {
		metadata[key] = value
	}
	for _, values := range incoming {
		for _, key := range []string{"title", "id", "icon", "url", "description", "type", "info"} {
			if value, present := values[key]; present {
				metadata[key] = value
			}
		}
	}
	return metadata
}

func matchesCardSnapshot(ctx context.Context, card Card, definition, snapshotFeed, snapshotParams Object) (bool, error) {
	if text(snapshotFeed["id"]) != card.FeedID || definition != nil && number(definition["version"]) != number(snapshotFeed["version"]) {
		return false, nil
	}
	feed := definition
	if feed == nil {
		feed = snapshotFeed
	}
	params, err := normalizeFeedParams(ctx, feed, object(card.Patch["params"]))
	return err == nil && canonical(params) == canonical(snapshotParams), err
}

func resolveCardMetadata(ctx context.Context, card Card, definition Object, snapshot *FeedResult) (Object, error) {
	var defaults, loaded Object
	if snapshot != nil {
		loaded = snapshot.Metadata
		if snapshot.Feed["metadata"] != nil {
			defaults = object(snapshot.Feed["metadata"])
		}
		if definition == nil {
			definition = snapshot.Feed
		}
	}
	if definition == nil {
		return nil, nil
	}
	if defaults == nil {
		var err error
		defaults, err = resolveFeedMetadata(ctx, definition, object(card.Patch["params"]))
		if err != nil {
			return nil, err
		}
	}
	if snapshot != nil && len(card.Metadata) > 0 {
		loaded = maps.Clone(loaded)
		for _, key := range snapshot.DefaultedFields {
			delete(loaded, key)
		}
	}
	return mergeFeedMetadata(defaults, card.Metadata, loaded), nil
}

// Callers hold cardMu while pinning a read or publishing a successful commit.
// Microseconds keep revisions ordered across normal daemon restarts and within JS's safe integers.
func (s *Server) nextCardRevision() int64 {
	revision := time.Now().UnixMicro()
	if revision <= s.cardRevision {
		revision = s.cardRevision + 1
	}
	s.cardRevision = revision
	return revision
}

// Read-only hosts retain successful loads in memory so later summaries do not
// regress to an older on-disk snapshot under a newer presentation revision.
func readonlyCardLoad(ctx context.Context, loads map[string]cardSnapshot, id string, card Card, definition Object) (*Load, error) {
	load, ok := loads[id]
	if !ok {
		return nil, nil
	}
	matches, err := matchesCardSnapshot(ctx, card, definition, load.Result.Feed, load.Params)
	if err != nil || !matches {
		return nil, err
	}
	return &load.Load, nil
}

func cardInputKey(card Card) string {
	input := Object{"feedId": card.FeedID, "params": object(card.Patch["params"])}
	if card.BrowserConnectionID != "" {
		input["browserConnectionId"] = card.BrowserConnectionID
	}
	if card.Metadata != nil {
		input["metadata"] = card.Metadata
	}
	return canonical([]any{input})
}

func cardPresentation(ctx context.Context, cardID string, card Card, definition Object, pending bool, snapshot *FeedResult, revision int64) (Object, error) {
	status := "available"
	if pending {
		status = "pending"
	} else if definition == nil {
		status = "missing"
	}
	feed := definition
	if feed == nil && snapshot != nil {
		feed = snapshot.Feed
	}
	var presentation any
	if feed != nil {
		presentation = Object{"id": feed["id"], "version": feed["version"], "source": feed["source"]}
	}
	state := Object{"cardId": cardID, "inputKey": cardInputKey(card), "revision": revision, "definitionStatus": status, "feed": presentation}
	metadata, err := resolveCardMetadata(ctx, card, definition, snapshot)
	if err != nil {
		return nil, err
	}
	if metadata != nil {
		state["metadata"] = metadata
	}
	return state, nil
}

func cardReadState(ctx context.Context, cardID string, card Card, definition Object, pending bool, snapshot *Load, revision int64) (Object, error) {
	var result *FeedResult
	if snapshot != nil {
		result = &snapshot.Result
	}
	state, err := cardPresentation(ctx, cardID, card, definition, pending, result, revision)
	if err != nil {
		return nil, err
	}
	state["content"] = nil
	if snapshot != nil {
		state["content"] = Object{"params": snapshot.Params, "feedVersion": snapshot.Result.Feed["version"], "items": snapshot.Result.Items, "fetchedAt": snapshot.FetchedAt}
	}
	return state, nil
}

func summarizeCard(ctx context.Context, id string, card Card, definition Object, snapshot *Load, revision int64) (Object, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if snapshot != nil {
		matches, _ := matchesCardSnapshot(ctx, card, definition, snapshot.Result.Feed, snapshot.Params)
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if !matches {
			snapshot = nil
		}
	}
	var snapshotResult *FeedResult
	if snapshot != nil {
		snapshotResult = &snapshot.Result
	}
	return cardPresentation(ctx, id, card, definition, false, snapshotResult, revision)
}

func (s *Server) ranking(ctx context.Context, input Object) (any, error) {
	card, ok := s.workspace.readCard(text(input["cardId"]))
	if !ok {
		return nil, invalid("LiveCard is unavailable")
	}
	itemMatch := "COALESCE(c.observed_url,i.url)=?"
	itemIdentity := text(input["url"])
	if id := text(input["id"]); id != "" {
		itemMatch = "c.observed_id=?"
		itemIdentity = id
	}
	rows, err := s.database.history.QueryContext(ctx, `SELECT o.observed_at,min(CASE WHEN i.id IS NOT NULL THEN si.position END) FROM history_datasets d JOIN history_observations o ON o.dataset_id=d.dataset_key LEFT JOIN history_snapshot_items si ON si.snapshot_id=o.snapshot_id LEFT JOIN history_contents c ON c.id=si.content_id LEFT JOIN history_items i ON i.id=c.item_id AND i.source_id=d.source_id AND `+itemMatch+` WHERE d.worker_id=? AND d.feed_id=? AND d.feed_version=? AND d.params_json=? AND o.kind='ranking' AND o.observed_at>=? GROUP BY o.id ORDER BY o.observed_at`, itemIdentity, card.HistoryScopeID, card.FeedID, input["feedVersion"], canonical(input["params"]), now()-86400000)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []any{}
	for rows.Next() {
		var at int64
		var position *int64
		if err := rows.Scan(&at, &position); err != nil {
			return nil, fmt.Errorf("Ranking history: %w", err)
		}
		result = append(result, Object{"observedAt": at, "position": position})
	}
	return result, rows.Err()
}
