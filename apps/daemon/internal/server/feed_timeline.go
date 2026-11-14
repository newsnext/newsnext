package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"sort"
	"strings"
)

// A card snapshot is a bounded display projection, distinct from both the shared
// execution cache and immutable collection observations. The initialization bit
// is persisted even below 50 items so history is consulted only once per input.
type cardSnapshot struct {
	Load
	TimelineInitialized bool `json:"timelineInitialized,omitempty"`
}

func (d *Database) initializeTimelineLoad(ctx context.Context, scope string, load Load) (Load, error) {
	kind, err := historyKind(load)
	if err != nil || kind != "timeline" || len(load.Result.Items) >= 50 || scope == "" {
		return load, err
	}
	// Search projections span Feed versions; use the exact retained dataset here.
	rows, err := d.history.QueryContext(ctx, `WITH candidates AS (
		SELECT i.url,c.value_json,o.metric_snapshot_id,si.position,
		ROW_NUMBER() OVER (PARTITION BY i.url ORDER BY o.observed_at DESC,o.id DESC,si.position) AS occurrence
		FROM history_datasets d JOIN history_observations o ON o.dataset_id=d.id
		JOIN history_snapshot_items si ON si.snapshot_id=o.snapshot_id
		JOIN history_contents c ON c.id=si.content_id JOIN history_items i ON i.id=c.item_id
		WHERE d.worker_id=? AND d.feed_id=? AND d.feed_version=? AND d.params_json=? AND o.kind='timeline'
	), latest AS (
		SELECT * FROM candidates WHERE occurrence=1
		ORDER BY json_extract(value_json,'$.publishedAt') DESC,url LIMIT 50
	)
	SELECT l.url,l.value_json,m.value_json FROM latest l
	LEFT JOIN history_metric_snapshot_items ms ON ms.snapshot_id=l.metric_snapshot_id AND ms.position=l.position
	LEFT JOIN history_metrics m ON m.id=ms.metric_id
	ORDER BY json_extract(l.value_json,'$.publishedAt') DESC,l.url`, scope, load.Result.Feed["id"], load.Result.Feed["version"], canonical(load.Params))
	if err != nil {
		return Load{}, err
	}
	defer rows.Close()
	history := load
	history.Result.Items = []json.RawMessage{}
	for rows.Next() {
		var url, content string
		var stats sql.NullString
		if err := rows.Scan(&url, &content, &stats); err != nil {
			return Load{}, err
		}
		suffix := ",\"url\":" + string(raw(url))
		if stats.Valid {
			suffix += ",\"stats\":" + stats.String
		}
		history.Result.Items = append(history.Result.Items, json.RawMessage(strings.TrimSuffix(content, "}")+suffix+"}"))
	}
	if err := rows.Err(); err != nil {
		return Load{}, err
	}
	return mergeTimelineLoad(load, &history), nil
}

// Only compatible automatic timelines accumulate items; list/ranking snapshots
// describe a complete collection whose missing entries must disappear.
func mergeTimelineLoad(load Load, previous *Load) Load {
	kind, err := historyKind(load)
	empty := len(load.Result.Items) == 0 && load.Result.Metadata["type"] == nil && object(load.Result.Feed["metadata"])["type"] == nil
	if err != nil || (kind != "timeline" && !empty) || previous == nil {
		return load
	}
	previousKind, err := historyKind(*previous)
	if err != nil || previousKind != "timeline" {
		return load
	}
	type entry struct {
		value       json.RawMessage
		publishedAt float64
	}
	items := make([]entry, 0, len(load.Result.Items)+len(previous.Result.Items))
	seen := map[string]bool{}
	for _, batch := range [][]json.RawMessage{load.Result.Items, previous.Result.Items} {
		for _, value := range batch {
			item := object(value)
			url := text(item["url"])
			if seen[url] {
				continue
			}
			seen[url] = true
			items = append(items, entry{value: value, publishedAt: number(item["publishedAt"])})
		}
	}
	sort.SliceStable(items, func(left, right int) bool { return items[left].publishedAt > items[right].publishedAt })
	load.Result.Items = make([]json.RawMessage, min(50, len(items)))
	for index := range load.Result.Items {
		load.Result.Items[index] = items[index].value
	}
	return load
}
