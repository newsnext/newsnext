package server

import (
	"context"
	"database/sql"

	"github.com/MoeForge/moego/json"
)

// Search keys are hashes, so derive them from the original dataset inputs.
// Multiple versions of one Feed can share a key.
func storageStreams(ctx context.Context, tx *sql.Tx, source string) (map[string]string, error) {
	rows, err := tx.QueryContext(ctx, "SELECT worker_id,feed_id,params_json,source_id FROM history_datasets WHERE ?='' OR source_id=?", source, source)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	streams := map[string]string{}
	for rows.Next() {
		var scope, feed, params, id string
		if err := rows.Scan(&scope, &feed, &params, &id); err != nil {
			return nil, err
		}
		var input Object
		if err := json.Unmarshal([]byte(params), &input); err != nil {
			return nil, err
		}
		streams[requestKey(scope, feed, input)] = id
	}
	return streams, rows.Err()
}

type storageCounts map[string]int64

type storageQuery interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}

// Read only covering indexes. Each observation or search row maps to one
// deletion. Shared objects and SQLite index pages are not individual records.
func (s *Server) storagePreview(ctx context.Context) (Object, error) {
	tx, err := s.database.history.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	streams, err := storageStreams(ctx, tx, "")
	if err != nil {
		return nil, err
	}
	stamp := now()
	history, read := storageCounts{}, storageCounts{}
	sources := map[string]storageCounts{}
	scan := func(db storageQuery, query string, totals storageCounts, streamOwners map[string]string) error {
		rows, err := db.QueryContext(ctx, `
 SELECT owner, count(*),
        count(*) FILTER (WHERE stamp < ?),
        count(*) FILTER (WHERE stamp < ?),
        count(*) FILTER (WHERE stamp < ?)
 FROM (`+query+`) GROUP BY owner`, stamp-7*dayMillis, stamp-30*dayMillis, stamp-90*dayMillis)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var owner string
			var all, week, month, quarter int64
			if err := rows.Scan(&owner, &all, &week, &month, &quarter); err != nil {
				return err
			}
			if streamOwners != nil {
				owner = streamOwners[owner]
			}
			if owner != "" && sources[owner] == nil {
				sources[owner] = storageCounts{}
			}
			for key, n := range (storageCounts{"all": all, "7": week, "30": month, "90": quarter}) {
				totals[key] += n
				if owner != "" {
					sources[owner][key] += n
				}
			}
		}
		return rows.Err()
	}
	if err = scan(tx, `
 SELECT d.source_id AS owner, o.observed_at AS stamp
 FROM history_datasets d INDEXED BY history_datasets_source
 CROSS JOIN history_observations o
 WHERE o.dataset_id=d.id AND o.`+unprotectedObservations, history, nil); err != nil {
		return nil, err
	}
	if err = scan(tx, "SELECT logical_stream_key AS owner,observed_at AS stamp FROM history_search_items INDEXED BY history_search_time", history, streams); err != nil {
		return nil, err
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	if err = scan(s.database.cache, "SELECT '' AS owner,read_at AS stamp FROM read_items", read, nil); err != nil {
		return nil, err
	}
	var requests int64
	if err = s.database.cache.QueryRowContext(ctx, "SELECT count(*) FROM cache_entries WHERE "+temporaryResponses).Scan(&requests); err != nil {
		return nil, err
	}
	return Object{"history": history, "read": read, "requests": requests, "sources": sources}, nil
}
