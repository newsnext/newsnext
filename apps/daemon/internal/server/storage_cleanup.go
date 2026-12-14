package server

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"strings"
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

func (s *Server) compactStorage(ctx context.Context) error {
	d := s.database
	if d.readonly {
		return fail("DATABASE_READ_ONLY", "Database is read-only")
	}

	for _, db := range []*sql.DB{d.cache, d.history} {
		// Avoid rewriting a large history database for a handful of empty pages.
		var free, size int64
		err := db.QueryRowContext(ctx, "SELECT page_size*freelist_count,page_size*page_count FROM pragma_page_size,pragma_freelist_count,pragma_page_count").Scan(&free, &size)
		if err != nil {
			return err
		}
		if free < 1<<20 || free < size/5 {
			continue
		}
		if db == d.history {
			d.writeMu.Lock()
			defer d.writeMu.Unlock()
		}
		_, err = compactDatabase(ctx, db)
		if err != nil {
			return err
		}
	}
	return nil
}

const (
	unprotectedObservations = "id NOT IN (SELECT observation_id FROM card_snapshots)"
	temporaryResponses      = "namespace='app-feed'"
	dayMillis               = int64(24 * time.Hour / time.Millisecond)
)

type storageRange struct{ start, end int64 }

func (r storageRange) valid() bool { return r.start >= 0 && r.end > r.start }
func storageInputRange(input Object) storageRange {
	span := object(input["range"])
	return storageRange{int64(number(span["start"])), int64(number(span["end"]))}
}

func (s *Server) cleanStorage(ctx context.Context, category, olderThan string, keys []string, span storageRange) (Object, error) {
	d := s.database
	if category == "history" && len(keys) == 0 {
		return nil, invalid("Select at least one history stream")
	}
	if len(keys) > 0 && category != "history" {
		return nil, invalid("Only history can be filtered by history stream")
	}
	if d.readonly {
		return nil, fail("DATABASE_READ_ONLY", "Database is read-only")
	}
	if olderThan != "custom" && span != (storageRange{}) {
		return nil, invalid("Unexpected date range")
	}
	cutoff := int64(1 << 53)
	switch olderThan {
	case "7", "30", "90":
		cutoff = retentionCutoff(now(), olderThan)
	case "custom":
		if !span.valid() {
			return nil, invalid("Invalid storage range")
		}
		cutoff = span.end
	case "all":
	default:
		return nil, invalid("Invalid cleanup period")
	}
	db := d.cache
	var removed int64
	switch category {
	case "history":
		if olderThan != "custom" {
			cutoff -= cutoff % storageHour
		}
		db = d.history
		d.writeMu.Lock()
		defer d.writeMu.Unlock()
		err := d.transactionLocked(ctx, func(tx *sql.Tx) error {
			var err error
			removed, err = pruneHistory(ctx, tx, []historyFilter{{span.start, cutoff, keys}})
			return err
		}, (*sql.Tx).Commit)
		if err != nil {
			return nil, err
		}
	case "read", "requests":
		var result sql.Result
		var err error
		if category == "read" {
			result, err = db.ExecContext(ctx, "DELETE FROM read_items WHERE read_at >= ? AND read_at < ?", span.start, cutoff)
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

type historyFilter struct {
	start, cutoff int64
	keys          []string // nil is reserved for uniform automatic retention
}

// Apply every retention period in one transaction, rebuilding shared indexes once.
func pruneHistory(ctx context.Context, tx *sql.Tx, filters []historyFilter) (int64, error) {
	var observationsWhere, searchWhere []string
	var args, searchArgs []any
	var datasetsByStream map[string][]string
	for _, filter := range filters {
		const period = "(observed_at >= ? AND observed_at < ?"
		if filter.keys == nil {
			observationsWhere = append(observationsWhere, period+")")
			searchWhere = append(searchWhere, period+")")
			args = append(args, filter.start, filter.cutoff)
			searchArgs = append(searchArgs, filter.start, filter.cutoff)
			continue
		}
		if datasetsByStream == nil {
			datasets, err := readHistoryDatasets(ctx, tx)
			if err != nil {
				return 0, err
			}
			datasetsByStream = make(map[string][]string, len(datasets))
			for _, d := range datasets {
				key := d.logicalKey()
				datasetsByStream[key] = append(datasetsByStream[key], d.id)
			}
		}
		var ids []string
		for _, key := range filter.keys {
			ids = append(ids, datasetsByStream[key]...)
		}
		if len(ids) == 0 {
			continue
		}
		observationsWhere = append(observationsWhere, period+" AND dataset_id IN (SELECT dataset_key FROM history_datasets WHERE id IN (SELECT value FROM json_each(?))))")
		searchWhere = append(searchWhere, period+" AND stream_id IN (SELECT id FROM history_streams WHERE logical_stream_key IN (SELECT value FROM json_each(?))))")
		args = append(args, filter.start, filter.cutoff, string(raw(ids)))
		searchArgs = append(searchArgs, filter.start, filter.cutoff, string(raw(filter.keys)))
	}
	if len(observationsWhere) == 0 {
		return 0, nil
	}
	observationSQL := "DELETE FROM history_observations WHERE " + unprotectedObservations + " AND (" + strings.Join(observationsWhere, " OR ") + ")"
	searchSQL := "DELETE FROM history_search_items WHERE " + strings.Join(searchWhere, " OR ")
	// The foreign key check otherwise scans every card payload per deletion.
	if _, err := tx.ExecContext(ctx, "CREATE INDEX cleanup_card ON card_snapshots(observation_id)"); err != nil {
		return 0, err
	}
	observations, err := tx.ExecContext(ctx, observationSQL, args...)
	if err != nil {
		return 0, err
	}
	if _, err = tx.ExecContext(ctx, "DROP INDEX cleanup_card"); err != nil {
		return 0, err
	}
	search, err := tx.ExecContext(ctx, searchSQL, searchArgs...)
	if err != nil {
		return 0, err
	}
	items, err := search.RowsAffected()
	if err != nil {
		return 0, err
	}
	n, err := observations.RowsAffected()
	if err != nil {
		return 0, err
	}
	// Merge FTS tombstones before VACUUM so deleted terms release pages too.
	if items > 0 {
		if _, err = tx.ExecContext(ctx, "DELETE FROM history_streams WHERE NOT EXISTS (SELECT 1 FROM history_search_items WHERE stream_id=history_streams.id)"); err != nil {
			return 0, err
		}
		if _, err = tx.ExecContext(ctx, "INSERT INTO history_search_fts(history_search_fts) VALUES('optimize')"); err != nil {
			return 0, err
		}
	}
	if n == 0 && items == 0 {
		return items, nil
	}
	// Build reverse indexes only for this transaction. Without them each FK
	// check on a shared parent scans its entire child table.
	for _, statement := range []string{
		"UPDATE history_datasets SET observation_count=(SELECT count(*) FROM history_observations WHERE dataset_id=history_datasets.dataset_key)",
		"DELETE FROM history_datasets WHERE observation_count=0",
		"CREATE INDEX cleanup_metadata ON history_observations(metadata_id)",
		"DELETE FROM history_metadata WHERE NOT EXISTS (SELECT 1 FROM history_observations WHERE metadata_id=history_metadata.id)",
		"DROP INDEX cleanup_metadata",
		"UPDATE history_datasets SET last_observed_at=(SELECT max(observed_at) FROM history_observations WHERE dataset_id=history_datasets.dataset_key)",
		"CREATE INDEX cleanup_snapshot ON history_observations(snapshot_id)",
		"CREATE INDEX cleanup_metrics ON history_observations(metric_snapshot_id)",
		"DELETE FROM history_snapshot_items WHERE snapshot_id NOT IN (SELECT snapshot_id FROM history_observations)",
		"DELETE FROM history_metric_snapshot_items WHERE snapshot_id NOT IN (SELECT metric_snapshot_id FROM history_observations)",
		"DELETE FROM history_snapshots WHERE id NOT IN (SELECT snapshot_id FROM history_observations)",
		"DELETE FROM history_metric_snapshots WHERE id NOT IN (SELECT metric_snapshot_id FROM history_observations)",
		"CREATE INDEX cleanup_search_content ON history_search_items(content_id)",
		"CREATE INDEX cleanup_search_metric ON history_search_items(metric_id)",
		"CREATE INDEX cleanup_content ON history_snapshot_items(content_id)",
		"CREATE INDEX cleanup_metric ON history_metric_snapshot_items(metric_id)",
		"CREATE INDEX cleanup_item ON history_contents(item_id)",
		"DELETE FROM history_contents WHERE id NOT IN (SELECT content_id FROM history_snapshot_items) AND NOT EXISTS (SELECT 1 FROM history_search_items WHERE content_id=history_contents.id)",
		"DELETE FROM history_metrics WHERE id NOT IN (SELECT metric_id FROM history_metric_snapshot_items) AND NOT EXISTS (SELECT 1 FROM history_search_items WHERE metric_id=history_metrics.id)",
		"DELETE FROM history_items WHERE id NOT IN (SELECT item_id FROM history_contents)",
		"DELETE FROM history_dictionaries WHERE NOT EXISTS (SELECT 1 FROM history_items WHERE source_id=history_dictionaries.source_id)",
		"DROP INDEX cleanup_search_content", "DROP INDEX cleanup_search_metric",
		"DROP INDEX cleanup_item", "DROP INDEX cleanup_metric", "DROP INDEX cleanup_content",
		"DROP INDEX cleanup_snapshot", "DROP INDEX cleanup_metrics",
	} {
		if _, err = tx.ExecContext(ctx, statement); err != nil {
			return 0, err
		}
	}
	return n + items, nil
}
