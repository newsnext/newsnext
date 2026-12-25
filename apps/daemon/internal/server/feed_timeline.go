package server

import (
	"context"
	"database/sql"
	"sort"

	"github.com/MoeForge/moego/json"
)

// A card snapshot is a bounded display projection, distinct from both the shared
// execution cache and immutable collection observations. The initialization bit
// is persisted even below 50 items so history is consulted only once per input.
type cardSnapshot struct {
	Load
	BrowserConnectionID string `json:"browserConnectionId,omitempty"`
	TimelineInitialized bool   `json:"timelineInitialized,omitempty"`
}

func (d *Database) initializeTimelineLoad(ctx context.Context, scope string, load Load) (Load, error) {
	kind, err := historyKind(load)
	if err != nil || kind != "timeline" || len(load.Result.Items) >= 50 || scope == "" {
		return load, err
	}
	// Search projections span Feed versions; use the exact retained dataset here.
	rows, err := d.history.QueryContext(ctx, `WITH candidates AS (
		SELECT i.url,c.payload,c.published_at,o.metric_snapshot_id,si.position,
		ROW_NUMBER() OVER (PARTITION BY i.id ORDER BY o.observed_at DESC,o.id DESC,si.position) AS occurrence
		FROM history_datasets d JOIN history_observations o ON o.dataset_id=d.dataset_key
		JOIN history_snapshot_items si ON si.snapshot_id=o.snapshot_id
		JOIN history_contents c ON c.id=si.content_id JOIN history_items i ON i.id=c.item_id
		WHERE d.worker_id=? AND d.feed_id=? AND d.feed_version=? AND d.params_json=? AND o.kind='timeline'
	), latest AS (
		SELECT * FROM candidates WHERE occurrence=1
		ORDER BY published_at DESC,url LIMIT 50
	)
	SELECT l.url,history_json(l.payload),m.value_json FROM latest l
	LEFT JOIN history_metric_snapshot_items ms ON ms.snapshot_id=l.metric_snapshot_id AND ms.position=l.position
	LEFT JOIN history_metrics m ON m.id=ms.metric_id
	ORDER BY l.published_at DESC,l.url`, scope, load.Result.Feed["id"], load.Result.Feed["version"], canonical(load.Params))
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
		item, err := restoreRetainedItem(content, url, stats)
		if err != nil {
			return Load{}, err
		}
		history.Result.Items = append(history.Result.Items, item)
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
	if err != nil || kind != "timeline" || previous == nil {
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
			key := feedItemKey(item)
			if seen[key] {
				continue
			}
			seen[key] = true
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
