package server

import (
	"context"
	"database/sql"
	"maps"
	"slices"

	"github.com/MoeForge/moego/json"
)

type windowRecord struct {
	id, feed string
	observationRecord
}

// Select timestamps before decoding any content. A dataset identifies a single
// Feed version and parameter set, even when several placements share it.
func windowRecords(ctx context.Context, tx *sql.Tx, ids []string, input Object, changes bool, limit int) ([]windowRecord, error) {
	args := []any{string(raw(ids)), input["from"], input["to"]}
	const from = ` FROM history_datasets d JOIN history_observations o ON o.dataset_id=d.dataset_key`
	const scope = ` WHERE d.id IN (SELECT value FROM json_each(?)) AND o.observed_at BETWEEN ? AND ?`
	const fields = `o.observed_at,o.feed_version,o.kind,m.value_json,o.snapshot_id,o.metric_snapshot_id`
	const metadata = ` LEFT JOIN history_metadata m ON m.id=o.metadata_id`
	query := "SELECT d.id,d.feed_id," + fields + from + metadata + scope
	order := "(o.observed_at,d.id)"
	if changes {
		query = `WITH page AS (
            SELECT d.id,d.feed_id,d.dataset_key,min(o.observed_at) AS first_at,max(o.observed_at) AS last_at` +
			from + scope + " GROUP BY d.id HAVING count(*)>1"
		order = "(last_at,d.id)"
	}
	if cursor := text(input["cursor"]); cursor != "" {
		var c struct {
			ID string `json:"id"`
			At *int64 `json:"at"`
		}
		if json.Unmarshal([]byte(cursor), &c) != nil || c.ID == "" || c.At == nil || *c.At < 0 {
			return nil, invalid("Invalid history cursor")
		}
		query += " AND " + order + "<(?,?)"
		args = append(args, *c.At, c.ID)
	}
	if changes {
		query += ` ORDER BY last_at DESC,d.id DESC LIMIT ?)
            SELECT p.id,p.feed_id,` + fields + ` FROM page p JOIN history_observations o
            ON o.dataset_id=p.dataset_key AND o.observed_at IN (p.first_at,p.last_at)` + metadata +
			" ORDER BY p.last_at DESC,p.id DESC,o.observed_at"
	} else {
		query += " ORDER BY o.observed_at DESC,d.id DESC LIMIT ?"
	}
	rows, err := tx.QueryContext(ctx, query, append(args, limit+1)...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var records []windowRecord
	for rows.Next() {
		var r windowRecord
		if err := rows.Scan(&r.id, &r.feed, &r.at, &r.version, &r.kind, &r.metadata, &r.snapshot, &r.metrics); err != nil {
			return nil, err
		}
		records = append(records, r)
	}
	return records, rows.Err()
}

func (s *Server) historyWindow(ctx context.Context, cards []scopedCard, filters map[string]*itemFilter, input Object, changes bool) (Object, error) {
	key := "observations"
	if changes {
		key = "changes"
	}
	result := Object{key: []any{}, "hasMore": false}
	if len(cards) == 0 {
		return result, nil
	}
	tx, err := s.database.history.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	owners, err := datasetOwners(ctx, tx, cards)
	if err != nil || len(owners) == 0 {
		return result, err
	}
	limit := 10
	if input["limit"] != nil {
		limit = int(number(input["limit"]))
	}
	records, err := windowRecords(ctx, tx, slices.Collect(maps.Keys(owners)), input, changes, limit)
	if err != nil {
		return nil, err
	}
	// A comparison selects two distinct endpoints per dataset, oldest first.
	if changes {
		limit *= 2
	}
	if len(records) > limit {
		records = records[:limit]
		last := records[limit-1]
		result["hasMore"] = true
		result["nextCursor"] = canonical(Object{"id": last.id, "at": last.at})
	}
	// Identical snapshots can occur at several timestamps. Reuse their items
	// only within the same dataset so placement-specific filters still apply.
	type keyForRead struct {
		id                string
		snapshot, metrics int64
	}
	lookup := make(map[keyForRead]int, len(records))
	indices := make([]int, len(records))
	batch := make([]snapshotRead, 0, len(records))
	for i, r := range records {
		key := keyForRead{r.id, r.snapshot, r.metrics}
		index, ok := lookup[key]
		if !ok {
			index = len(batch)
			lookup[key] = index
			batch = append(batch, snapshotRead{snapshot: r.snapshot, metrics: r.metrics, blocked: blockForOwners(owners[r.id], filters)})
		}
		indices[i] = index
	}
	if err := readSnapshotItems(ctx, tx, batch); err != nil {
		return nil, err
	}
	entries := make([]any, 0, len(records))
	var before Object
	for i, r := range records {
		entry := r.value(batch[indices[i]].items)
		if changes {
			if i%2 == 0 {
				before = entry
				continue
			}
			entry = diffObservations(before, entry)
		}
		entry["datasetId"], entry["feedId"], entry["feedVersion"], entry["cardIds"] = r.id, r.feed, r.version, owners[r.id]
		entries = append(entries, entry)
	}
	result[key] = entries
	return result, nil
}
