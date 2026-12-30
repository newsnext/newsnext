package server

import (
	"context"
	"database/sql"
	"fmt"
	"strings"

	"github.com/MoeForge/moego/json"
)

type cardProjection struct {
	id        string
	createdAt int64
	value     json.RawMessage
}

func (p *cardProjection) store(ctx context.Context, tx *sql.Tx, scope string, observationID int64, changed bool) (bool, error) {
	if len(p.value) > 16<<20 || !json.Valid(p.value) {
		return false, invalid("Invalid card snapshot")
	}
	if !changed {
		// Separate cards may share the same observation. Only preserve this
		// card's revision when its own previous observation had the same data.
		row := tx.QueryRowContext(ctx, `SELECT EXISTS (
			SELECT 1 FROM card_snapshots c
			JOIN history_observations prev ON prev.id=c.observation_id
			JOIN history_observations curr ON curr.id=?
			WHERE c.card_id=? AND c.scope_id=? AND c.card_created_at=?
			AND prev.dataset_id=curr.dataset_id AND prev.snapshot_id=curr.snapshot_id
			AND prev.metric_snapshot_id=curr.metric_snapshot_id AND prev.kind=curr.kind
			AND prev.metadata_id IS curr.metadata_id)`, observationID, p.id, scope, p.createdAt)
		var same bool
		if err := row.Scan(&same); err != nil {
			return false, err
		}
		if same {
			_, err := tx.ExecContext(ctx, "UPDATE card_snapshots SET snapshot_json=?,observation_id=? WHERE card_id=?", string(p.value), observationID, p.id)
			return false, err
		}
	}
	// A new row allocates a monotonic change revision even for a shared or
	// replayed observation. Deleting the last card cannot rewind the watermark.
	_, err := tx.ExecContext(ctx, `INSERT OR REPLACE INTO card_snapshots(card_id,scope_id,card_created_at,snapshot_json,observation_id)
		VALUES(?,?,?,?,?)`, p.id, scope, p.createdAt, string(p.value), observationID)
	return true, err
}

type cardSnapshotReader interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}

// Fetch only the indexed projections, omitting item arrays for summary reads.
func cardSnapshots(ctx context.Context, reader cardSnapshotReader, ids []string, cards map[string]Card, summary bool) (map[string]cardSnapshot, error) {
	result := make(map[string]cardSnapshot)
	if len(ids) == 0 {
		return result, nil
	}
	column := "snapshot_json"
	if summary {
		column = "json_remove(snapshot_json, '$.result.items')"
	}
	args := make([]any, len(ids))
	for i, id := range ids {
		args[i] = id
	}
	query := "SELECT card_id,scope_id,card_created_at," + column + " FROM card_snapshots WHERE card_id IN (" + strings.TrimSuffix(strings.Repeat("?,", len(ids)), ",") + ")"
	rows, err := reader.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id, scope, value string
		var createdAt int64
		if err := rows.Scan(&id, &scope, &createdAt, &value); err != nil {
			return nil, err
		}
		card, ok := cards[id]
		if !ok || scope != card.HistoryScopeID || createdAt != card.CreatedAt {
			continue
		}
		var saved cardSnapshot
		// The decoded snapshot owns this immutable buffer. Items can keep
		// their raw slices through filtering and encoding without another copy.
		if err := json.UnmarshalNoCopy([]byte(value), &saved); err != nil {
			return nil, fmt.Errorf("invalid stored snapshot for card %s: %w", id, err)
		}
		saved.stored = true
		result[id] = saved
	}
	return result, rows.Err()
}

// Maintenance and startup recovery need only these indexed rows, never historical items.
type cardProjectionVersion struct {
	scope     string
	createdAt int64
	revision  int64
}

func (v cardProjectionVersion) matches(card Card) bool {
	return v.scope == card.HistoryScopeID && v.createdAt == card.CreatedAt
}
func (d *Database) cardProjectionVersions(ctx context.Context) (map[string]cardProjectionVersion, error) {
	rows, err := d.history.QueryContext(ctx, "SELECT card_id,scope_id,card_created_at,change_revision FROM card_snapshots")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	versions := make(map[string]cardProjectionVersion)
	for rows.Next() {
		var id string
		var v cardProjectionVersion
		if err := rows.Scan(&id, &v.scope, &v.createdAt, &v.revision); err != nil {
			return nil, err
		}
		versions[id] = v
	}
	return versions, rows.Err()
}
