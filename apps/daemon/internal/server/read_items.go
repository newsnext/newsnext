package server

import (
	"context"
	"strings"
)

const maxReadItemBatch = 200

func validReadIdentity(value string) bool {
	return len(value) <= 8192 && strings.TrimSpace(value) != ""
}

// Read status shares cache storage, but never enters Workspace, history or Feed reads.
func (d *Database) queryReadItems(ctx context.Context, feedID string, itemIDs []string) ([]string, error) {
	result := []string{}
	if !validReadIdentity(feedID) || len(itemIDs) > maxReadItemBatch {
		return result, invalid("Invalid Feed or read item batch")
	}
	for _, itemID := range itemIDs {
		if !validReadIdentity(itemID) {
			return result, invalid("Invalid read item ID")
		}
	}
	if len(itemIDs) == 0 || d.cache == nil {
		return result, nil
	}
	args := []any{feedID}
	for _, itemID := range itemIDs {
		args = append(args, itemID)
	}
	rows, err := d.cache.QueryContext(ctx, "SELECT item_id FROM read_items WHERE feed_id=? AND item_id IN ("+strings.TrimSuffix(strings.Repeat("?,", len(itemIDs)), ",")+")", args...)
	if err != nil {
		return result, err
	}
	defer rows.Close()
	for rows.Next() {
		var itemID string
		if err := rows.Scan(&itemID); err != nil {
			return result, err
		}
		result = append(result, itemID)
	}
	return result, rows.Err()
}

func (d *Database) markItemRead(ctx context.Context, feedID, itemID string) error {
	if !validReadIdentity(feedID) || !validReadIdentity(itemID) {
		return invalid("Invalid Feed or read item ID")
	}
	if d.readonly {
		return fail("DATABASE_READ_ONLY", "Cache database is read-only")
	}
	_, err := d.cache.ExecContext(ctx, "INSERT INTO read_items(feed_id,item_id,read_at) VALUES(?,?,?) ON CONFLICT(feed_id,item_id) DO NOTHING", feedID, itemID, now())
	return err
}
