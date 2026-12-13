package server

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"strconv"
	"time"
)

// File lengths include WAL and shared-memory files. Split free database
// pages out of the main files, never out of the sidecars.
func (s *Server) storageUsage(ctx context.Context) (Object, error) {
	usage := Object{"retention": s.storageRetention()}
	var free, sidecars int64
	for _, store := range []struct {
		key, path string
		db        *sql.DB
	}{
		{"history", s.database.path, s.database.history},
		{"cache", s.database.cachePath, s.database.cache},
		{"workspace", s.workspace.path, nil},
	} {
		var size int64
		for _, suffix := range []string{"", "-wal", "-shm", "-journal"} {
			info, err := os.Stat(store.path + suffix)
			if errors.Is(err, os.ErrNotExist) {
				continue
			}
			if err != nil {
				return nil, err
			}
			if suffix == "" {
				size = info.Size()
			} else {
				sidecars += info.Size()
			}
		}
		if store.db != nil {
			idle, err := freeStorage(ctx, store.db)
			if err != nil {
				return nil, err
			}
			idle = min(idle, size)
			free += idle
			size -= idle
		}
		usage[store.key] = size
	}
	usage["free"] = free
	usage["sidecars"] = sidecars
	return usage, nil
}

func freeStorage(ctx context.Context, db *sql.DB) (int64, error) {
	var free int64
	err := db.QueryRowContext(ctx, "SELECT page_size*freelist_count FROM pragma_page_size,pragma_freelist_count").Scan(&free)
	return free, err
}

func compactDatabase(ctx context.Context, db *sql.DB) (bool, error) {
	if _, err := db.ExecContext(ctx, "VACUUM"); err != nil {
		return false, err
	}
	var busy, logPages, checkpointed int
	err := db.QueryRowContext(ctx, "PRAGMA wal_checkpoint(TRUNCATE)").Scan(&busy, &logPages, &checkpointed)
	return busy == 0, err
}

func (s *Server) compactStorage(ctx context.Context) (Object, error) {
	d := s.database
	if d.readonly {
		return nil, fail("DATABASE_READ_ONLY", "Database is read-only")
	}
	complete := true
	for _, db := range []*sql.DB{d.cache, d.history} {
		free, err := freeStorage(ctx, db)
		if err != nil {
			return nil, err
		}
		if free == 0 {
			continue
		}
		if db == d.history {
			d.writeMu.Lock()
			defer d.writeMu.Unlock()
		}
		ok, err := compactDatabase(ctx, db)
		if err != nil {
			return nil, err
		}
		complete = complete && ok
	}
	return Object{"compacted": complete}, nil
}

const (
	unprotectedObservations = "id NOT IN (SELECT observation_id FROM card_snapshots)"
	temporaryResponses      = "namespace='app-feed'"
	dayMillis               = int64(24 * time.Hour / time.Millisecond)
)

func (s *Server) cleanStorage(ctx context.Context, category, olderThan, source string) (Object, error) {
	d := s.database
	if source != "" && category != "history" {
		return nil, invalid("Only history can be filtered by source")
	}
	if d.readonly {
		return nil, fail("DATABASE_READ_ONLY", "Database is read-only")
	}
	cutoff := int64(1 << 53)
	switch olderThan {
	case "7", "30", "90":
		days, _ := strconv.Atoi(olderThan)
		cutoff = now() - int64(days)*dayMillis
	case "all":
	default:
		return nil, invalid("Invalid cleanup period")
	}
	db := d.cache
	var removed int64
	switch category {
	case "history":
		db = d.history
		d.writeMu.Lock()
		defer d.writeMu.Unlock()
		err := d.transactionLocked(ctx, func(tx *sql.Tx) error {
			var err error
			removed, err = pruneHistory(ctx, tx, cutoff, source)
			return err
		}, (*sql.Tx).Commit)
		if err != nil {
			return nil, err
		}
	case "read", "requests":
		var result sql.Result
		var err error
		if category == "read" {
			result, err = db.ExecContext(ctx, "DELETE FROM read_items WHERE read_at < ?", cutoff)
		} else {
			if olderThan != "all" {
				return nil, invalid("Invalid request cache period")
			}
			result, err = db.ExecContext(ctx, "DELETE FROM cache_entries WHERE "+temporaryResponses)
		}
		if err != nil {
			return nil, err
		}
		removed, err = result.RowsAffected()
		if err != nil {
			return nil, err
		}
		if category == "read" && removed > 0 {
			s.events.publish(Event{Name: "itemsRead.cleared", Payload: Object{}})
		}
		if category == "requests" {
			s.invalidateFeedRequests()
		}
	default:
		return nil, invalid("Invalid cleanup category")
	}
	// Deletion is already committed. Report a failed compaction separately.
	compacted := true
	if removed > 0 {
		ok, err := compactDatabase(ctx, db)
		compacted = ok && err == nil
	}
	return Object{"removed": removed, "compacted": compacted}, nil
}

func pruneHistory(ctx context.Context, tx *sql.Tx, cutoff int64, source string) (int64, error) {
	// Keep the observations powering current offline cards. Search has its own
	// per-item timestamps and deletion triggers that maintain the FTS index.
	observationSQL := "DELETE FROM history_observations WHERE observed_at < ? AND " + unprotectedObservations
	args := []any{cutoff}
	if source != "" {
		observationSQL += " AND dataset_id IN (SELECT id FROM history_datasets WHERE source_id=?)"
		args = append(args, source)
	}
	observations, err := tx.ExecContext(ctx, observationSQL, args...)
	if err != nil {
		return 0, err
	}
	var items int64
	remove := func(query string, args ...any) error {
		result, err := tx.ExecContext(ctx, "DELETE FROM history_search_items WHERE observed_at < ?"+query, args...)
		if err != nil {
			return err
		}
		count, err := result.RowsAffected()
		items += count
		return err
	}
	if source == "" {
		if err = remove("", cutoff); err != nil {
			return 0, err
		}
	} else {
		streams, err := storageStreams(ctx, tx, source)
		if err != nil {
			return 0, err
		}
		for key := range streams {
			if err = remove(" AND logical_stream_key=?", cutoff, key); err != nil {
				return 0, err
			}
		}
	}
	n, err := observations.RowsAffected()
	if err != nil {
		return 0, err
	}
	// Merge FTS tombstones before VACUUM so deleted terms release pages too.
	if items > 0 {
		if _, err = tx.ExecContext(ctx, "INSERT INTO history_search_fts(history_search_fts) VALUES('optimize')"); err != nil {
			return 0, err
		}
	}
	if n == 0 {
		return items, nil
	}
	// Build reverse indexes only for this transaction. Without them each FK
	// check on a shared parent scans its entire child table.
	for _, statement := range []string{
		"UPDATE history_datasets SET observation_count=(SELECT count(*) FROM history_observations WHERE dataset_id=history_datasets.id)",
		"DELETE FROM history_datasets WHERE observation_count=0",
		"UPDATE history_datasets SET last_observed_at=(SELECT max(observed_at) FROM history_observations WHERE dataset_id=history_datasets.id)",
		"CREATE INDEX cleanup_snapshot ON history_observations(snapshot_id)",
		"CREATE INDEX cleanup_metrics ON history_observations(metric_snapshot_id)",
		"DELETE FROM history_snapshot_items WHERE snapshot_id NOT IN (SELECT snapshot_id FROM history_observations)",
		"DELETE FROM history_metric_snapshot_items WHERE snapshot_id NOT IN (SELECT metric_snapshot_id FROM history_observations)",
		"DELETE FROM history_snapshots WHERE id NOT IN (SELECT snapshot_id FROM history_observations)",
		"DELETE FROM history_metric_snapshots WHERE id NOT IN (SELECT metric_snapshot_id FROM history_observations)",
		"CREATE INDEX cleanup_content ON history_snapshot_items(content_id)",
		"CREATE INDEX cleanup_metric ON history_metric_snapshot_items(metric_id)",
		"CREATE INDEX cleanup_item ON history_contents(item_id)",
		"DELETE FROM history_contents WHERE id NOT IN (SELECT content_id FROM history_snapshot_items)",
		"DELETE FROM history_metrics WHERE id NOT IN (SELECT metric_id FROM history_metric_snapshot_items)",
		"DELETE FROM history_items WHERE id NOT IN (SELECT item_id FROM history_contents)",
		"DROP INDEX cleanup_item", "DROP INDEX cleanup_metric", "DROP INDEX cleanup_content",
		"DROP INDEX cleanup_snapshot", "DROP INDEX cleanup_metrics",
	} {
		if _, err = tx.ExecContext(ctx, statement); err != nil {
			return 0, err
		}
	}
	return n + items, nil
}
