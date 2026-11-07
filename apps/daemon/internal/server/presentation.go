package server

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
)

type cardSummarySnapshot struct {
	Params   Object     `json:"params"`
	Result   FeedResult `json:"result"`
	LoadedAt *int64     `json:"loadedAt"`
}

func (s *Server) cardSummaries(ctx context.Context, ids []string) (any, error) {
	data := s.workspace.Read().Data
	feeds := s.catalog.Feeds()
	result := []any{}
	appendSummary := func(id string, snapshot *cardSummarySnapshot) error {
		card, ok := data.LiveCards[id]
		if !ok {
			return nil
		}
		summary, err := summarizeCard(ctx, id, card, feeds[card.FeedID], snapshot, now())
		if err == nil {
			result = append(result, summary)
		}
		return err
	}
	if s.database.cache == nil {
		for _, id := range ids {
			if err := appendSummary(id, nil); err != nil {
				return nil, err
			}
		}
		return result, ctx.Err()
	}
	for offset := 0; offset < len(ids); offset += 100 {
		end := offset + 100
		if end > len(ids) {
			end = len(ids)
		}
		batch := ids[offset:end]
		if len(batch) == 0 {
			continue
		}
		args := []any{"app-card"}
		for _, id := range batch {
			args = append(args, id)
		}
		rows, err := s.database.cache.QueryContext(ctx, "SELECT key,json_extract(value_json,'$.params','$.result.feed','$.result.metadata','$.loadedAt') FROM cache_entries WHERE namespace=? AND key IN ("+strings.TrimSuffix(strings.Repeat("?,", len(batch)), ",")+") AND (expires_at IS NULL OR expires_at>?)", append(args, now())...)
		if err != nil {
			return nil, err
		}
		snapshots := map[string]*cardSummarySnapshot{}
		for rows.Next() {
			var id, value string
			if err := rows.Scan(&id, &value); err != nil {
				rows.Close()
				return nil, err
			}
			var fields []json.RawMessage
			if json.Unmarshal([]byte(value), &fields) == nil && len(fields) == 4 {
				var snapshot cardSummarySnapshot
				if json.Unmarshal(fields[0], &snapshot.Params) == nil && json.Unmarshal(fields[1], &snapshot.Result.Feed) == nil && json.Unmarshal(fields[2], &snapshot.Result.Metadata) == nil && json.Unmarshal(fields[3], &snapshot.LoadedAt) == nil {
					snapshots[id] = &snapshot
				}
			}
		}
		err = rows.Err()
		rows.Close()
		if err != nil {
			return nil, err
		}
		for _, id := range batch {
			if err := appendSummary(id, snapshots[id]); err != nil {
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

func summarizeCard(ctx context.Context, id string, card Card, definition Object, snapshot *cardSummarySnapshot, checkedAt int64) (Object, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if snapshot != nil {
		feed := definition
		if feed == nil {
			feed = snapshot.Result.Feed
		}
		params, err := normalizeFeedParams(ctx, feed, object(card.Patch["params"]))
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if err != nil || text(snapshot.Result.Feed["id"]) != card.FeedID || (definition != nil && canonical(definition["version"]) != canonical(snapshot.Result.Feed["version"])) || canonical(params) != canonical(snapshot.Params) {
			snapshot = nil
		}
	}
	feed := definition
	if feed == nil && snapshot != nil {
		feed = snapshot.Result.Feed
	}
	result := Object{"cardId": id, "definitionAvailable": definition != nil, "feed": feed, "checkedAt": checkedAt, "loadedAt": nil}
	if snapshot != nil && snapshot.LoadedAt != nil {
		result["loadedAt"] = *snapshot.LoadedAt
	}
	if feed == nil {
		return result, nil
	}
	var defaults Object
	if snapshot != nil {
		defaults = object(snapshot.Result.Feed["metadata"])
	}
	if snapshot == nil || snapshot.Result.Feed["metadata"] == nil {
		var err error
		defaults, err = resolveFeedMetadata(ctx, feed, object(card.Patch["params"]))
		if err != nil {
			return nil, err
		}
	}
	var loaded Object
	if snapshot != nil {
		loaded = snapshot.Result.Metadata
	}
	result["metadata"] = mergeFeedMetadata(defaults, card.InitialMetadata, loaded)
	return result, nil
}

func (s *Server) ranking(ctx context.Context, input Object) (any, error) {
	card, ok := s.workspace.Read().Data.LiveCards[text(input["cardId"])]
	if !ok {
		return nil, invalid("LiveCard is unavailable")
	}
	rows, err := s.database.history.QueryContext(ctx, `SELECT o.observed_at,min(CASE WHEN i.id IS NOT NULL THEN si.position END) FROM history_datasets d JOIN history_observations o ON o.dataset_id=d.id LEFT JOIN history_snapshot_items si ON si.snapshot_id=o.snapshot_id LEFT JOIN history_contents c ON c.id=si.content_id LEFT JOIN history_items i ON i.id=c.item_id AND i.source_id=d.source_id AND i.url=? WHERE d.worker_id=? AND d.feed_id=? AND d.feed_version=? AND d.params_json=? AND o.kind='ranking' AND o.observed_at>=? GROUP BY o.id ORDER BY o.observed_at`, text(input["url"]), card.HistoryScopeID, card.FeedID, input["feedVersion"], canonical(input["params"]), now()-86400000)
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
