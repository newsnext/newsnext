package server

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"errors"
	"strings"

	"github.com/MoeForge/moego/json"
)

func historyKind(load Load) (string, error) {
	kind := load.Result.Metadata["type"]
	if kind == nil {
		kind = object(load.Result.Feed["metadata"])["type"]
	}
	if kind != nil {
		if kind == "list" || kind == "ranking" {
			return text(kind), nil
		}
		return "", invalid("Retained Feed presentation must be list or ranking")
	}
	previous := float64(9007199254740991)
	for _, raw := range load.Result.Items {
		var item Object
		if json.Unmarshal(raw, &item) != nil {
			return "", invalid("Invalid retained item")
		}
		n, ok := item["publishedAt"].(float64)
		if !ok || n < 0 || n > previous || n != float64(int64(n)) {
			return "list", nil
		}
		previous = n
	}
	if len(load.Result.Items) > 0 {
		return "timeline", nil
	}
	return "list", nil
}

// A byte-identical collection can reuse an observation with one indexed lookup.
// Different encodings are verified against their
// stored content, order, metrics and presentation before reuse.
func observationInputHash(kind string, metadata sql.NullString, items []json.RawMessage) []byte {
	hash := sha256.New()
	hash.Write([]byte(kind))
	hash.Write([]byte{0})
	hash.Write([]byte(metadata.String))
	for _, item := range items {
		hash.Write([]byte{0})
		hash.Write(item)
	}
	return hash.Sum(nil)
}

func sqlID(ctx context.Context, tx *sql.Tx, table, hash string) (int64, error) {
	var id int64
	err := tx.QueryRowContext(ctx, "SELECT id FROM "+table+" WHERE fingerprint=?", hash).Scan(&id)
	return id, err
}
func (d *Database) Retain(scope string, load Load) (bool, error) {
	return d.RetainContext(context.Background(), scope, load)
}
func (d *Database) RetainContext(ctx context.Context, scope string, load Load) (bool, error) {
	inserted, _, err := d.retainContext(ctx, scope, load, nil)
	return inserted, err
}

// RetainChangedContext retains every observation but reports changes to content,
// metrics or presentation, so repeated identical collections do not rerun Widgets.
func (d *Database) RetainChangedContext(ctx context.Context, scope string, load Load) (bool, error) {
	_, changed, err := d.retainContext(ctx, scope, load, nil)
	return changed, err
}
func (d *Database) retainContext(ctx context.Context, scope string, load Load, projection *cardProjection) (bool, bool, error) {
	d.writeMu.Lock()
	defer d.writeMu.Unlock()
	return d.retainLocked(ctx, scope, load, projection, (*sql.Tx).Commit)
}

func (d *Database) retainLocked(ctx context.Context, scope string, load Load, projection *cardProjection, commit func(*sql.Tx) error) (bool, bool, error) {
	if scope == "" || load.FetchedAt < 0 || load.FetchedAt > 9007199254740991 {
		return false, false, invalid("Invalid retained load")
	}
	feedID := text(load.Result.Feed["id"])
	source, _, ok := strings.Cut(feedID, ":")
	if !ok || source == "" {
		return false, false, invalid("Feed has no Source")
	}
	kind, err := historyKind(load)
	if err != nil {
		return false, false, err
	}
	version := int(number(load.Result.Feed["version"]))
	params := canonical(load.Params)
	var metadata sql.NullString
	if load.Result.Metadata != nil {
		metadata = sql.NullString{String: string(raw(load.Result.Metadata)), Valid: true}
	}
	inputHash := observationInputHash(kind, metadata, load.Result.Items)
	retained, changed := false, false
	err = d.transactionLocked(ctx, func(tx *sql.Tx) error {
		var datasetID string
		err := tx.QueryRowContext(ctx, "SELECT id FROM history_datasets WHERE worker_id=? AND feed_id=? AND feed_version=? AND params_json=?", scope, feedID, version, params).Scan(&datasetID)
		if errors.Is(err, sql.ErrNoRows) {
			datasetID = id()
			_, err = tx.ExecContext(ctx, "INSERT INTO history_datasets(id,worker_id,feed_id,feed_version,source_id,params_json,last_observed_at,observation_count) VALUES(?,?,?,?,?,?,?,0)", datasetID, scope, feedID, version, source, params, load.FetchedAt)
		}
		if err != nil {
			return err
		}
		storeProjection := func(observationID int64) error {
			if projection == nil {
				return nil
			}
			var err error
			changed, err = projection.store(ctx, tx, scope, observationID, changed)
			return err
		}
		var existing struct {
			id, snapshot, metrics int64
			inputHash             []byte
			kind                  string
			metadata              sql.NullString
		}
		err = tx.QueryRowContext(ctx, "SELECT id,input_hash,snapshot_id,metric_snapshot_id,kind,metadata_json FROM history_observations WHERE dataset_id=? AND observed_at=?", datasetID, load.FetchedAt).Scan(&existing.id, &existing.inputHash, &existing.snapshot, &existing.metrics, &existing.kind, &existing.metadata)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if err == nil && bytes.Equal(existing.inputHash, inputHash) {
			return storeProjection(existing.id)
		}
		contentIDs, metricIDs := []int64{}, [][2]int64{}
		for index, entry := range load.Result.Items {
			if err := ctx.Err(); err != nil {
				return err
			}
			var value Object
			if err := json.Unmarshal(entry, &value); err != nil {
				return err
			}
			url := text(value["url"])
			if url == "" {
				return invalid("Retained item has no URL")
			}
			content, infoOrder, err := contentValue(entry)
			if err != nil {
				return err
			}
			var parsed Object
			json.Unmarshal(content, &parsed)
			itemKey := feedItemKey(value)
			identityKey := itemKey
			if text(value["id"]) != "" {
				identityKey = fingerprint("history-item-id", []any{scope, feedID, load.Params, text(value["id"])})
			}
			identity := []any{source, identityKey, parsed}
			if parsed["info"] != nil {
				identity = append(identity, infoOrder)
			}
			hash := fingerprint("history-content", identity)
			contentID, err := sqlID(ctx, tx, "history_contents", hash)
			if errors.Is(err, sql.ErrNoRows) {
				if _, err = tx.ExecContext(ctx, "INSERT OR IGNORE INTO history_items(source_id,url,identity_key) VALUES(?,?,?)", source, url, identityKey); err != nil {
					return err
				}
				var itemID int64
				if err = tx.QueryRowContext(ctx, "SELECT id FROM history_items WHERE source_id=? AND identity_key=?", source, identityKey).Scan(&itemID); err != nil {
					return err
				}
				result, err := tx.ExecContext(ctx, "INSERT INTO history_contents(item_id,fingerprint,value_json) VALUES(?,?,?)", itemID, hash, string(content))
				if err != nil {
					return err
				}
				contentID, err = result.LastInsertId()
				if err != nil {
					return err
				}
			} else if err != nil {
				return err
			}
			contentIDs = append(contentIDs, contentID)
			if stats, present := value["stats"]; present {
				hash := fingerprint("history-metrics", stats)
				metricID, err := sqlID(ctx, tx, "history_metrics", hash)
				if errors.Is(err, sql.ErrNoRows) {
					result, err := tx.ExecContext(ctx, "INSERT INTO history_metrics(fingerprint,value_json) VALUES(?,?)", hash, canonical(stats))
					if err != nil {
						return err
					}
					metricID, err = result.LastInsertId()
					if err != nil {
						return err
					}
				} else if err != nil {
					return err
				}
				metricIDs = append(metricIDs, [2]int64{int64(index + 1), metricID})
			}
			if _, err := tx.ExecContext(ctx, "INSERT INTO history_search_items(logical_stream_key,item_key,url,title_folded,text_folded,published_at,observed_at,value_json) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(logical_stream_key,item_key) DO UPDATE SET url=excluded.url,title_folded=excluded.title_folded,text_folded=excluded.text_folded,published_at=excluded.published_at,observed_at=excluded.observed_at,value_json=excluded.value_json WHERE excluded.observed_at>history_search_items.observed_at", requestKey(scope, feedID, load.Params), itemKey, url, strings.ToLower(feedText(value["title"])), foldText(value), publicationTime(value["publishedAt"]), load.FetchedAt, string(entry)); err != nil {
				return err
			}
		}
		snapshotHash := fingerprint("history-snapshot", contentIDs)
		snapshotID, err := sqlID(ctx, tx, "history_snapshots", snapshotHash)
		if errors.Is(err, sql.ErrNoRows) {
			result, err := tx.ExecContext(ctx, "INSERT INTO history_snapshots(fingerprint,item_count) VALUES(?,?)", snapshotHash, len(contentIDs))
			if err != nil {
				return err
			}
			snapshotID, _ = result.LastInsertId()
			for index, contentID := range contentIDs {
				if _, err := tx.ExecContext(ctx, "INSERT INTO history_snapshot_items VALUES(?,?,?)", snapshotID, index+1, contentID); err != nil {
					return err
				}
			}
		} else if err != nil {
			return err
		}
		metricHash := fingerprint("history-metric-snapshot", metricIDs)
		metricSnapshotID, err := sqlID(ctx, tx, "history_metric_snapshots", metricHash)
		if errors.Is(err, sql.ErrNoRows) {
			result, err := tx.ExecContext(ctx, "INSERT INTO history_metric_snapshots(fingerprint) VALUES(?)", metricHash)
			if err != nil {
				return err
			}
			metricSnapshotID, _ = result.LastInsertId()
			for _, metric := range metricIDs {
				if _, err := tx.ExecContext(ctx, "INSERT INTO history_metric_snapshot_items VALUES(?,?,?)", metricSnapshotID, metric[0], metric[1]); err != nil {
					return err
				}
			}
		} else if err != nil {
			return err
		}
		if existing.id != 0 {
			if existing.snapshot != snapshotID || existing.metrics != metricSnapshotID || existing.kind != kind || existing.metadata != metadata {
				return fail("ABORTED", "A different collection already exists for this dataset at the same timestamp")
			}
			if _, err := tx.ExecContext(ctx, "UPDATE history_observations SET input_hash=? WHERE id=?", inputHash, existing.id); err != nil {
				return err
			}
			return storeProjection(existing.id)
		}
		var previousSnapshot, previousMetrics int64
		var previousKind string
		var previousMetadata sql.NullString
		previousErr := tx.QueryRowContext(ctx, "SELECT snapshot_id,metric_snapshot_id,kind,metadata_json FROM history_observations WHERE dataset_id=? ORDER BY observed_at DESC,id DESC LIMIT 1", datasetID).Scan(&previousSnapshot, &previousMetrics, &previousKind, &previousMetadata)
		if previousErr != nil && !errors.Is(previousErr, sql.ErrNoRows) {
			return previousErr
		}
		changed = errors.Is(previousErr, sql.ErrNoRows) || previousSnapshot != snapshotID || previousMetrics != metricSnapshotID || previousKind != kind || previousMetadata != metadata
		observation, err := tx.ExecContext(ctx, "INSERT INTO history_observations(dataset_id,observed_at,feed_version,kind,metadata_json,input_hash,snapshot_id,metric_snapshot_id) VALUES(?,?,?,?,?,?,?,?)", datasetID, load.FetchedAt, version, kind, metadata, inputHash, snapshotID, metricSnapshotID)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, "UPDATE history_datasets SET last_observed_at=max(last_observed_at,?),observation_count=observation_count+1 WHERE id=?", load.FetchedAt, datasetID); err != nil {
			return err
		}
		retained = true
		if projection == nil {
			return nil
		}
		observationID, err := observation.LastInsertId()
		if err != nil {
			return err
		}
		return storeProjection(observationID)
	}, commit)
	return retained, changed, err
}
func feedText(value any) string {
	switch value := value.(type) {
	case string:
		return value
	case []any:
		var parts []string
		for _, part := range value {
			parts = append(parts, feedText(part))
		}
		return strings.Join(parts, "")
	case map[string]any:
		return text(value["text"])
	}
	return ""
}
