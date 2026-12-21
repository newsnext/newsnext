package server

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"errors"
	"maps"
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
// For other encodings compare content, order, metrics and presentation.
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

func sqlID(ctx context.Context, tx *sql.Tx, table string, hash []byte) (int64, error) {
	var id int64
	err := tx.QueryRowContext(ctx, "SELECT id FROM "+table+" WHERE fingerprint=?", hash).Scan(&id)
	return id, err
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
	// Cached Feed results omit empty metadata. The same observation must hash identically on replay.
	if len(load.Result.Metadata) > 0 {
		metadata = sql.NullString{String: string(raw(load.Result.Metadata)), Valid: true}
	}
	inputHash := observationInputHash(kind, metadata, load.Result.Items)
	retained, changed := false, false
	err = d.transactionLocked(ctx, func(tx *sql.Tx) error {
		var datasetID int64
		err := tx.QueryRowContext(ctx, "SELECT dataset_key FROM history_datasets WHERE worker_id=? AND feed_id=? AND feed_version=? AND params_json=?", scope, feedID, version, params).Scan(&datasetID)
		if errors.Is(err, sql.ErrNoRows) {
			err = tx.QueryRowContext(ctx, "INSERT INTO history_datasets(id,worker_id,feed_id,feed_version,source_id,params_json,last_observed_at,observation_count) VALUES(?,?,?,?,?,?,?,0) RETURNING dataset_key", id(), scope, feedID, version, source, params, load.FetchedAt).Scan(&datasetID)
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
		err = tx.QueryRowContext(ctx, "SELECT id,input_hash,snapshot_id,metric_snapshot_id,kind,(SELECT value_json FROM history_metadata WHERE id=metadata_id) FROM history_observations WHERE dataset_id=? AND observed_at=?", datasetID, load.FetchedAt).Scan(&existing.id, &existing.inputHash, &existing.snapshot, &existing.metrics, &existing.kind, &existing.metadata)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if err == nil && bytes.Equal(existing.inputHash, inputHash) {
			return storeProjection(existing.id)
		}
		var streamID, dictionaryID int64
		if len(load.Result.Items) > 0 {
			key := requestKey(scope, feedID, load.Params)
			if _, err := tx.ExecContext(ctx, "INSERT INTO history_streams(logical_stream_key) VALUES(?) ON CONFLICT DO NOTHING", key); err != nil {
				return err
			}
			if err := tx.QueryRowContext(ctx, "SELECT id,coalesce((SELECT id FROM history_dictionaries WHERE source_id=?),0) FROM history_streams WHERE logical_stream_key=?", source, key).Scan(&streamID, &dictionaryID); err != nil {
				return err
			}
		}
		var previousSnapshot, previousMetrics int64
		var previousAt int64
		var previousHash []byte
		var previousKind string
		var previousMetadata sql.NullString
		previousErr := tx.QueryRowContext(ctx, "SELECT observed_at,input_hash,snapshot_id,metric_snapshot_id,kind,(SELECT value_json FROM history_metadata WHERE id=metadata_id) FROM history_observations WHERE dataset_id=? ORDER BY observed_at DESC,id DESC LIMIT 1", datasetID).Scan(&previousAt, &previousHash, &previousSnapshot, &previousMetrics, &previousKind, &previousMetadata)
		if previousErr != nil && !errors.Is(previousErr, sql.ErrNoRows) {
			return previousErr
		}

		// Only advance search rows still owned by the previous observation.
		// Another Feed version can publish into the same logical stream.
		reuse := existing.id == 0 && load.FetchedAt > previousAt && bytes.Equal(previousHash, inputHash)
		if reuse && len(load.Result.Items) > 0 {
			reuse, err = refreshSearchTimes(ctx, tx, datasetID, streamID, previousAt, load)
			if err != nil {
				return err
			}
		}
		snapshotID, metricSnapshotID := previousSnapshot, previousMetrics
		if !reuse {
			snapshotID, metricSnapshotID, err = d.retainSnapshots(ctx, tx, scope, source, feedID, streamID, dictionaryID, load)
			if err != nil {
				return err
			}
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
		changed = errors.Is(previousErr, sql.ErrNoRows) || previousSnapshot != snapshotID || previousMetrics != metricSnapshotID || previousKind != kind || previousMetadata != metadata
		var metadataID sql.NullInt64
		if metadata.Valid {
			if _, err := tx.ExecContext(ctx, "INSERT INTO history_metadata(value_json) VALUES(?) ON CONFLICT DO NOTHING", metadata); err != nil {
				return err
			}
			if err := tx.QueryRowContext(ctx, "SELECT id FROM history_metadata WHERE value_json=?", metadata).Scan(&metadataID); err != nil {
				return err
			}
		}
		observation, err := tx.ExecContext(ctx, "INSERT INTO history_observations(dataset_id,observed_at,feed_version,kind,metadata_id,input_hash,snapshot_id,metric_snapshot_id) VALUES(?,?,?,?,?,?,?,?)", datasetID, load.FetchedAt, version, kind, metadataID, inputHash, snapshotID, metricSnapshotID)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, "UPDATE history_datasets SET last_observed_at=max(last_observed_at,?),observation_count=observation_count+1 WHERE dataset_key=?", load.FetchedAt, datasetID); err != nil {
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

func refreshSearchTimes(ctx context.Context, tx *sql.Tx, datasetID, streamID, previousAt int64, load Load) (bool, error) {
	keys := make([]string, 0, len(load.Result.Items))
	for _, entry := range load.Result.Items {
		var item struct {
			ID  string `json:"id"`
			URL string `json:"url"`
		}
		if err := json.Unmarshal(entry, &item); err != nil {
			return false, nil
		}
		keys = append(keys, feedItemKey(Object{"id": item.ID, "url": item.URL}))
	}
	// A timestamp shared by two versions does not identify a unique publisher.
	result, err := tx.ExecContext(ctx, `UPDATE history_search_items SET observed_at=?
 WHERE stream_id=? AND item_key IN (SELECT value FROM json_each(?)) AND observed_at=?
 AND NOT EXISTS (SELECT 1 FROM history_datasets d JOIN history_observations o ON o.dataset_id=d.dataset_key
 WHERE d.worker_id=(SELECT worker_id FROM history_datasets WHERE dataset_key=?)
 AND d.feed_id=? AND d.params_json=? AND d.feed_version!=? AND o.observed_at=?)`,
		load.FetchedAt, streamID, string(raw(keys)), previousAt, datasetID, text(load.Result.Feed["id"]), canonical(load.Params), int(number(load.Result.Feed["version"])), previousAt)
	if err != nil {
		return false, err
	}
	n, err := result.RowsAffected()
	return n == int64(len(keys)), err
}

func (d *Database) retainSnapshots(ctx context.Context, tx *sql.Tx, scope, source, feedID string, streamID, dictionaryID int64, load Load) (snapshotID, metricSnapshotID int64, err error) {
	contentIDs := make([]int64, 0, len(load.Result.Items))
	metricIDs := [][2]int64{}
	upsertSearch, err := tx.PrepareContext(ctx, `INSERT INTO history_search_items
 (stream_id,item_key,url,title_folded,text_folded,published_at,observed_at,content_id,metric_id)
 VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(stream_id,item_key) DO UPDATE SET
 url=excluded.url,title_folded=excluded.title_folded,text_folded=excluded.text_folded,
 published_at=excluded.published_at,observed_at=excluded.observed_at,
 content_id=excluded.content_id,metric_id=excluded.metric_id
 WHERE excluded.observed_at>history_search_items.observed_at`)
	if err != nil {
		return 0, 0, err
	}
	defer upsertSearch.Close()
	for index, entry := range load.Result.Items {
		if err := ctx.Err(); err != nil {
			return 0, 0, err
		}
		var value Object
		if err := json.Unmarshal(entry, &value); err != nil {
			return 0, 0, err
		}
		url := text(value["url"])
		if url == "" {
			return 0, 0, invalid("Retained item has no URL")
		}
		hasID := text(value["id"]) != ""
		parsed := maps.Clone(value)
		delete(parsed, "stats")
		if !hasID {
			delete(parsed, "url")
		}
		itemKey := feedItemKey(value)
		identityKey := itemKey
		if hasID {
			identityKey = fingerprint("history-item-id", []any{scope, feedID, load.Params, text(value["id"])})
		}
		identity := []any{source, identityKey, parsed}
		// Only ordered info needs the raw fields before the content lookup.
		var content json.RawMessage
		if parsed["info"] != nil {
			var infoOrder []string
			content, infoOrder, err = contentValue(entry, parsed)
			if err != nil {
				return 0, 0, err
			}
			identity = append(identity, infoOrder)
		}
		hash := fingerprintBytes("history-content", identity)
		contentID, err := sqlID(ctx, tx, "history_contents", hash)
		if errors.Is(err, sql.ErrNoRows) {
			if _, err = tx.ExecContext(ctx, "INSERT OR IGNORE INTO history_items(source_id,url,identity_key) VALUES(?,?,?)", source, url, identityKey); err != nil {
				return 0, 0, err
			}
			var itemID int64
			if err = tx.QueryRowContext(ctx, "SELECT id FROM history_items WHERE source_id=? AND identity_key=?", source, identityKey).Scan(&itemID); err != nil {
				return 0, 0, err
			}
			if content == nil {
				content, _, err = contentValue(entry, parsed)
				if err != nil {
					return 0, 0, err
				}
			}
			payload, err := d.codec.encode(dictionaryID, content)
			if err != nil {
				return 0, 0, err
			}
			result, err := tx.ExecContext(ctx, "INSERT INTO history_contents(item_id,fingerprint,observed_id,observed_url,published_at,payload) VALUES(?,?,?,?,?,?)", itemID, hash, parsed["id"], parsed["url"], parsed["publishedAt"], payload)
			if err != nil {
				return 0, 0, err
			}
			contentID, err = result.LastInsertId()
			if err != nil {
				return 0, 0, err
			}
		} else if err != nil {
			return 0, 0, err
		}
		contentIDs = append(contentIDs, contentID)
		var metric sql.NullInt64
		if stats, present := value["stats"]; present {
			hash := fingerprintBytes("history-metrics", stats)
			metricID, err := sqlID(ctx, tx, "history_metrics", hash)
			if errors.Is(err, sql.ErrNoRows) {
				result, err := tx.ExecContext(ctx, "INSERT INTO history_metrics(fingerprint,value_json) VALUES(?,?)", hash, canonical(stats))
				if err != nil {
					return 0, 0, err
				}
				metricID, err = result.LastInsertId()
				if err != nil {
					return 0, 0, err
				}
			} else if err != nil {
				return 0, 0, err
			}
			metric = sql.NullInt64{Int64: metricID, Valid: true}
			metricIDs = append(metricIDs, [2]int64{int64(index + 1), metricID})
		}
		if _, err := upsertSearch.ExecContext(ctx, streamID, itemKey, url, strings.ToLower(feedText(value["title"])), foldText(value), publicationTime(value["publishedAt"]), load.FetchedAt, contentID, metric); err != nil {
			return 0, 0, err
		}
	}
	snapshotHash := fingerprintBytes("history-snapshot", contentIDs)
	snapshotID, err = sqlID(ctx, tx, "history_snapshots", snapshotHash)
	if errors.Is(err, sql.ErrNoRows) {
		result, err := tx.ExecContext(ctx, "INSERT INTO history_snapshots(fingerprint,item_count) VALUES(?,?)", snapshotHash, len(contentIDs))
		if err != nil {
			return 0, 0, err
		}
		snapshotID, err = result.LastInsertId()
		if err != nil {
			return 0, 0, err
		}
		for index, contentID := range contentIDs {
			if _, err := tx.ExecContext(ctx, "INSERT INTO history_snapshot_items VALUES(?,?,?)", snapshotID, index+1, contentID); err != nil {
				return 0, 0, err
			}
		}
	} else if err != nil {
		return 0, 0, err
	}
	metricHash := fingerprintBytes("history-metric-snapshot", metricIDs)
	metricSnapshotID, err = sqlID(ctx, tx, "history_metric_snapshots", metricHash)
	if errors.Is(err, sql.ErrNoRows) {
		result, err := tx.ExecContext(ctx, "INSERT INTO history_metric_snapshots(fingerprint) VALUES(?)", metricHash)
		if err != nil {
			return 0, 0, err
		}
		metricSnapshotID, err = result.LastInsertId()
		if err != nil {
			return 0, 0, err
		}
		for _, metric := range metricIDs {
			if _, err := tx.ExecContext(ctx, "INSERT INTO history_metric_snapshot_items VALUES(?,?,?)", metricSnapshotID, metric[0], metric[1]); err != nil {
				return 0, 0, err
			}
		}
	} else if err != nil {
		return 0, 0, err
	}

	return snapshotID, metricSnapshotID, nil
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
