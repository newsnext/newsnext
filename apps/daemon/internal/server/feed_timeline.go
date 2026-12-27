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

func (d *Database) displaySnapshot(ctx context.Context, scope string, load Load, previous *cardSnapshot) (cardSnapshot, error) {
	kind, err := load.collectionKind()
	if err != nil {
		return cardSnapshot{}, err
	}
	snapshot := cardSnapshot{Load: load, TimelineInitialized: kind == "timeline"}
	if !snapshot.TimelineInitialized {
		return snapshot, nil
	}
	if previous != nil && previous.TimelineInitialized {
		snapshot.Result.Items = mergeTimelineItems(load.Result.Items, previous.Result.Items)
		return snapshot, nil
	}
	if len(load.Result.Items) >= 50 || scope == "" {
		return snapshot, nil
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
		return cardSnapshot{}, err
	}
	defer rows.Close()
	var history []json.RawMessage
	for rows.Next() {
		var url, content string
		var stats sql.NullString
		if err := rows.Scan(&url, &content, &stats); err != nil {
			return cardSnapshot{}, err
		}
		item, err := restoreRetainedItem(content, url, stats)
		if err != nil {
			return cardSnapshot{}, err
		}
		history = append(history, item)
	}
	if err := rows.Err(); err != nil {
		return cardSnapshot{}, err
	}
	snapshot.Result.Items = mergeTimelineItems(load.Result.Items, history)
	return snapshot, nil
}

func mergeTimelineItems(incoming, previous []json.RawMessage) []json.RawMessage {
	type entry struct {
		value       json.RawMessage
		publishedAt float64
	}
	items := make([]entry, 0, len(incoming)+len(previous))
	seen := map[string]bool{}
	for _, batch := range [][]json.RawMessage{incoming, previous} {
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
	result := make([]json.RawMessage, min(50, len(items)))
	for index := range result {
		result[index] = items[index].value
	}
	return result
}
