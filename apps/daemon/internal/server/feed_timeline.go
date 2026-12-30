package server

import (
	"context"
	"database/sql"

	"github.com/MoeForge/moego/json"
)

// A card snapshot is a bounded display projection, distinct from both the shared
// execution cache and immutable collection observations.
type cardSnapshot struct {
	Load
	stored              bool
	BrowserConnectionID string `json:"browserConnectionId,omitempty"`
}

func (d *Database) displaySnapshot(ctx context.Context, scope string, load Load, previous *cardSnapshot) (cardSnapshot, error) {
	kind, err := load.collectionKind()
	if err != nil {
		return cardSnapshot{}, err
	}
	snapshot := cardSnapshot{Load: load}
	if kind != "timeline" {
		return snapshot, nil
	}
	if err := initializeContracts(); err != nil {
		return cardSnapshot{}, err
	}
	// Prefer the incoming copy of a post. Check the size after deduplication
	// so a full batch with repeated posts can still be backfilled.
	items := make([]json.RawMessage, 0, len(load.Result.Items)+maxFeedItems)
	seen := make(map[string]bool, len(load.Result.Items))
	add := func(item json.RawMessage) {
		key := rawFeedItemKey(item)
		if !seen[key] {
			seen[key] = true
			items = append(items, item)
		}
	}
	for _, item := range load.Result.Items {
		add(item)
	}
	if previous != nil && previous.feedType() == "timeline" {
		for _, item := range previous.Result.Items {
			// A bad retained item must not prevent a fresh collection from committing.
			if err := ctx.Err(); err != nil {
				return cardSnapshot{}, err
			}
			if previous.stored && validateStoredItem(item) != nil {
				continue
			}
			add(item)
		}
	} else if scope != "" && len(items) < maxFeedItems {
		if err := d.backfillTimeline(ctx, scope, load, add); err != nil {
			return cardSnapshot{}, err
		}
	}
	order := timelineOrder(items)
	snapshot.Result.Items = make([]json.RawMessage, min(maxFeedItems, len(items)))
	for i := range snapshot.Result.Items {
		snapshot.Result.Items[i] = items[order[i]]
	}
	return snapshot, nil
}

func (d *Database) backfillTimeline(ctx context.Context, scope string, load Load, add func(json.RawMessage)) error {
	// Search projections span Feed versions; use the exact retained dataset here.
	rows, err := d.history.QueryContext(ctx, `WITH candidates AS (
		SELECT i.url,c.payload,c.published_at,o.metric_snapshot_id,si.position,o.observed_at,
		ROW_NUMBER() OVER (PARTITION BY i.id ORDER BY o.observed_at DESC,o.id DESC,si.position) AS occurrence
		FROM history_datasets d JOIN history_observations o ON o.dataset_id=d.dataset_key
		JOIN history_snapshot_items si ON si.snapshot_id=o.snapshot_id
		JOIN history_contents c ON c.id=si.content_id JOIN history_items i ON i.id=c.item_id
		WHERE d.worker_id=? AND d.feed_id=? AND d.feed_version=? AND d.params_json=? AND o.kind='timeline'
	), latest AS (
		SELECT * FROM candidates WHERE occurrence=1
		ORDER BY published_at DESC,observed_at DESC,position LIMIT ?
	)
	SELECT l.url,history_json(l.payload),m.value_json FROM latest l
	LEFT JOIN history_metric_snapshot_items ms ON ms.snapshot_id=l.metric_snapshot_id AND ms.position=l.position
	LEFT JOIN history_metrics m ON m.id=ms.metric_id
	ORDER BY l.published_at DESC,l.observed_at DESC,l.position`, scope, load.Result.Feed["id"], load.Result.Feed["version"], canonical(load.Params), maxFeedItems)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var url, content string
		var stats sql.NullString
		if err := rows.Scan(&url, &content, &stats); err != nil {
			return err
		}
		item, err := restoreRetainedItem(content, url, stats)
		if err != nil || validateStoredItem(item) != nil {
			continue
		}
		add(item)
	}
	return rows.Err()
}
