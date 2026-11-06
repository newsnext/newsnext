package server

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
)

func (s *Server) cardSummaries(ctx context.Context, ids []string) (any, error) {
	data := s.workspace.Read().Data
	feeds := s.catalog.Feeds()
	inputs := []any{}
	if s.database.cache == nil {
		for _, id := range ids {
			if card, ok := data.LiveCards[id]; ok {
				inputs = append(inputs, Object{"card": cardValue(id, card), "definition": feeds[card.FeedID], "snapshot": nil, "checkedAt": now()})
			}
		}
		output, err := s.engine.Run(ctx, "summaries", inputs, s.Config.Root, s.scriptHost(), nil, parseXML)
		if err != nil {
			return nil, scriptError(err)
		}
		return output.Value, nil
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
		snapshots := map[string]any{}
		for rows.Next() {
			var id, value string
			if err := rows.Scan(&id, &value); err != nil {
				rows.Close()
				return nil, err
			}
			var fields []json.RawMessage
			if json.Unmarshal([]byte(value), &fields) == nil && len(fields) == 4 {
				snapshots[id] = Object{"params": fields[0], "result": Object{"feed": fields[1], "metadata": fields[2]}, "loadedAt": fields[3]}
			}
		}
		err = rows.Err()
		rows.Close()
		if err != nil {
			return nil, err
		}
		for _, id := range batch {
			card, ok := data.LiveCards[id]
			if !ok {
				continue
			}
			inputs = append(inputs, Object{"card": cardValue(id, card), "definition": feeds[card.FeedID], "snapshot": snapshots[id], "checkedAt": now()})
		}
	}
	output, err := s.engine.Run(ctx, "summaries", inputs, s.Config.Root, s.scriptHost(), nil, parseXML)
	if err != nil {
		return nil, scriptError(err)
	}
	return output.Value, nil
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
