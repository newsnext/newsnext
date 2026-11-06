package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"
)

type Dataset struct {
	ID               string          `json:"id"`
	HistoryScopeID   string          `json:"historyScopeId"`
	FeedID           string          `json:"feedId"`
	FeedVersion      int             `json:"feedVersion"`
	SourceID         string          `json:"sourceId"`
	Params           json.RawMessage `json:"params"`
	LastObservedAt   int64           `json:"lastObservedAt"`
	ObservationCount int64           `json:"observationCount"`
}

const datasetColumns = "id,worker_id,feed_id,feed_version,source_id,params_json,last_observed_at,observation_count"

func scanDataset(row interface{ Scan(...any) error }) (Dataset, error) {
	var d Dataset
	var params string
	err := row.Scan(&d.ID, &d.HistoryScopeID, &d.FeedID, &d.FeedVersion, &d.SourceID, &params, &d.LastObservedAt, &d.ObservationCount)
	d.Params = json.RawMessage(params)
	return d, err
}
func (d *Database) dataset(ctx context.Context, id string) (*Dataset, error) {
	result, err := scanDataset(d.history.QueryRowContext(ctx, "SELECT "+datasetColumns+" FROM history_datasets WHERE id=?", id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &result, err
}
func completeness() Object { return Object{"complete": true, "warnings": []string{}} }
func (d *Database) QueryHistory(ctx context.Context, input Object) (any, error) {
	if err := validateHistory(input); err != nil {
		return nil, err
	}
	limit := int(number(input["limit"]))
	if input["limit"] == nil {
		limit = 50
	}
	if limit < 1 || limit > 250 {
		return nil, invalid("limit must be between 1 and 250")
	}
	switch text(input["type"]) {
	case "datasets":
		conditions, args := []string{}, []any{}
		for _, pair := range [][2]string{{"historyScopeId", "worker_id"}, {"sourceId", "source_id"}, {"feedId", "feed_id"}, {"feedVersion", "feed_version"}} {
			if value, ok := input[pair[0]]; ok {
				conditions = append(conditions, pair[1]+"=?")
				args = append(args, value)
			}
		}
		if cursor := text(input["cursor"]); cursor != "" {
			var c struct {
				LastObservedAt int64  `json:"lastObservedAt"`
				ID             string `json:"id"`
			}
			if json.Unmarshal([]byte(cursor), &c) != nil || c.LastObservedAt < 0 || c.ID == "" {
				return nil, invalid("Invalid dataset cursor")
			}
			conditions = append(conditions, "(last_observed_at<? OR (last_observed_at=? AND id>?))")
			args = append(args, c.LastObservedAt, c.LastObservedAt, c.ID)
		}
		where := ""
		if len(conditions) > 0 {
			where = " WHERE " + strings.Join(conditions, " AND ")
		}
		args = append(args, limit+1)
		rows, err := d.history.QueryContext(ctx, "SELECT "+datasetColumns+" FROM history_datasets"+where+" ORDER BY last_observed_at DESC,id LIMIT ?", args...)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		datasets := []Dataset{}
		for rows.Next() {
			item, err := scanDataset(rows)
			if err != nil {
				return nil, err
			}
			datasets = append(datasets, item)
		}
		if err := rows.Err(); err != nil {
			return nil, err
		}
		more := len(datasets) > limit
		if more {
			datasets = datasets[:limit]
		}
		result := Object{"datasets": datasets, "hasMore": more}
		if more {
			last := datasets[len(datasets)-1]
			result["nextCursor"] = canonical(Object{"id": last.ID, "lastObservedAt": last.LastObservedAt})
		}
		return result, nil
	case "observations":
		dataset, err := d.dataset(ctx, text(input["datasetId"]))
		if err != nil {
			return nil, err
		}
		result := Object{"completeness": completeness(), "hasMore": false, "observations": []any{}}
		if dataset == nil {
			return result, nil
		}
		result["dataset"] = dataset
		from, to, cursor := int64(number(input["from"])), int64(9007199254740991), int64(-1)
		if input["to"] != nil {
			to = int64(number(input["to"]))
		}
		if input["cursor"] != nil {
			cursor = int64(number(input["cursor"]))
		}
		if from > to {
			return nil, invalid("from must not exceed to")
		}
		rows, err := d.history.QueryContext(ctx, "SELECT o.observed_at,o.feed_version,o.kind,o.metadata_json,s.item_count FROM history_observations o JOIN history_snapshots s ON s.id=o.snapshot_id WHERE o.dataset_id=? AND o.observed_at>=? AND o.observed_at<=? AND o.observed_at>? ORDER BY o.observed_at LIMIT ?", dataset.ID, from, to, cursor, limit+1)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		items := []any{}
		for rows.Next() {
			var timestamp int64
			var version, count int
			var kind string
			var metadata sql.NullString
			if err := rows.Scan(&timestamp, &version, &kind, &metadata, &count); err != nil {
				return nil, err
			}
			item := Object{"observedAt": timestamp, "feedVersion": version, "kind": kind, "itemCount": count}
			if metadata.Valid {
				item["metadata"] = json.RawMessage(metadata.String)
			}
			items = append(items, item)
		}
		if err := rows.Err(); err != nil {
			return nil, err
		}
		if len(items) > limit {
			items = items[:limit]
			result["hasMore"] = true
			result["nextCursor"] = object(items[len(items)-1])["observedAt"]
		}
		result["observations"] = items
		return result, nil
	case "get":
		return d.observation(ctx, text(input["datasetId"]), int64(number(input["observedAt"])))
	case "compare":
		return d.compare(ctx, text(input["datasetId"]), int64(number(input["before"])), int64(number(input["after"])))
	default:
		return nil, invalid("Unknown history query type")
	}
}
func (d *Database) observation(ctx context.Context, datasetID string, at int64) (Object, error) {
	dataset, err := d.dataset(ctx, datasetID)
	if err != nil {
		return nil, err
	}
	result := Object{"completeness": completeness()}
	if dataset == nil {
		return result, nil
	}
	result["dataset"] = dataset
	var version int
	var kind string
	var metadata sql.NullString
	var snapshot, metrics int64
	err = d.history.QueryRowContext(ctx, "SELECT feed_version,kind,metadata_json,snapshot_id,metric_snapshot_id FROM history_observations WHERE dataset_id=? AND observed_at=?", datasetID, at).Scan(&version, &kind, &metadata, &snapshot, &metrics)
	if errors.Is(err, sql.ErrNoRows) {
		return result, nil
	}
	if err != nil {
		return nil, err
	}
	rows, err := d.history.QueryContext(ctx, "SELECT s.position,i.source_id,i.url,c.value_json,m.value_json FROM history_snapshot_items s JOIN history_contents c ON c.id=s.content_id JOIN history_items i ON i.id=c.item_id LEFT JOIN history_metric_snapshot_items ms ON ms.snapshot_id=? AND ms.position=s.position LEFT JOIN history_metrics m ON m.id=ms.metric_id WHERE s.snapshot_id=? ORDER BY s.position", metrics, snapshot)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []any{}
	for rows.Next() {
		var position int
		var source, url, content string
		var stats sql.NullString
		if err := rows.Scan(&position, &source, &url, &content, &stats); err != nil {
			return nil, err
		}
		if !json.Valid([]byte(content)) {
			return nil, fmt.Errorf("Invalid stored content")
		}
		suffix := ",\"url\":" + string(raw(url))
		if content == "{}" {
			suffix = "\"url\":" + string(raw(url))
		}
		if stats.Valid {
			suffix += ",\"stats\":" + stats.String
		}
		value := json.RawMessage(strings.TrimSuffix(content, "}") + suffix + "}")

		items = append(items, Object{"position": position, "identity": Object{"sourceId": source, "url": url}, "value": value})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	observation := Object{"items": items, "kind": kind, "observedAt": at, "feedVersion": version}
	if metadata.Valid {
		observation["metadata"] = json.RawMessage(metadata.String)
	}
	result["observation"] = observation
	return result, nil
}
func (d *Database) compare(ctx context.Context, datasetID string, before, after int64) (Object, error) {
	if before > after {
		return nil, invalid("before must not exceed after")
	}
	old, err := d.observation(ctx, datasetID, before)
	if err != nil {
		return nil, err
	}
	current, err := d.observation(ctx, datasetID, after)
	if err != nil {
		return nil, err
	}
	warnings := []string{}
	if old["observation"] == nil {
		warnings = append(warnings, fmt.Sprintf("Before observation %d is unavailable", before))
	}
	if current["observation"] == nil {
		warnings = append(warnings, fmt.Sprintf("After observation %d is unavailable", after))
	}
	result := Object{"completeness": Object{"complete": len(warnings) == 0, "warnings": warnings}}
	if old["dataset"] != nil {
		result["dataset"] = old["dataset"]
	} else if current["dataset"] != nil {
		result["dataset"] = current["dataset"]
	}
	if len(warnings) > 0 {
		return result, nil
	}
	index := func(observation Object) map[string]Object {
		result := map[string]Object{}
		for _, item := range array(observation["items"]) {
			entry := object(item)
			result[canonical(entry["identity"])] = entry
		}
		return result
	}
	previous, next := index(object(old["observation"])), index(object(current["observation"]))
	added, removed, moved, updated := []any{}, []any{}, []any{}, []any{}
	for _, item := range array(object(current["observation"])["items"]) {
		entry := object(item)
		key := canonical(entry["identity"])
		was, ok := previous[key]
		if !ok {
			added = append(added, entry)
			continue
		}
		if object(old["observation"])["kind"] == "ranking" && object(current["observation"])["kind"] == "ranking" && number(was["position"]) != number(entry["position"]) {
			moved = append(moved, Object{"identity": entry["identity"], "beforePosition": was["position"], "afterPosition": entry["position"]})
		}
		keys := map[string]bool{}
		for key := range object(was["value"]) {
			keys[key] = true
		}
		for key := range object(entry["value"]) {
			keys[key] = true
		}
		changed := []string{}
		for key := range keys {
			if storedValueFields(was["value"])[key] != storedValueFields(entry["value"])[key] {
				changed = append(changed, key)
			}
		}
		sort.Strings(changed)
		if len(changed) > 0 {
			updated = append(updated, Object{"identity": entry["identity"], "before": was, "after": entry, "changedFields": changed})
		}
	}
	for _, item := range array(object(old["observation"])["items"]) {
		entry := object(item)
		if next[canonical(entry["identity"])] == nil {
			removed = append(removed, entry)
		}
	}
	result["diff"] = Object{"added": added, "missing": removed, "moved": moved, "updated": updated, "beforeObservedAt": before, "afterObservedAt": after}
	return result, nil
}
func rawFields(value json.RawMessage) ([][2]json.RawMessage, error) {
	decoder := json.NewDecoder(strings.NewReader(string(value)))
	if _, err := decoder.Token(); err != nil {
		return nil, err
	}
	result := [][2]json.RawMessage{}
	for decoder.More() {
		token, err := decoder.Token()
		if err != nil {
			return nil, err
		}
		var field json.RawMessage
		if err := decoder.Decode(&field); err != nil {
			return nil, err
		}
		result = append(result, [2]json.RawMessage{raw(token), field})
	}
	_, err := decoder.Token()
	return result, err
}
func contentValue(value json.RawMessage) (json.RawMessage, []string, error) {
	fields, err := rawFields(value)
	if err != nil {
		return nil, nil, err
	}
	parts := []string{}
	info := []string{}
	for _, field := range fields {
		var key string
		json.Unmarshal(field[0], &key)
		if key == "url" || key == "stats" {
			continue
		}
		parts = append(parts, string(field[0])+":"+string(field[1]))
		if key == "info" {
			entries, _ := rawFields(field[1])
			for _, entry := range entries {
				var key string
				json.Unmarshal(entry[0], &key)
				info = append(info, key)
			}
		}
	}
	return json.RawMessage("{" + strings.Join(parts, ",") + "}"), info, nil
}
func publicationTime(value any) any {
	if s, ok := value.(string); ok {
		if n, err := strconv.ParseFloat(s, 64); err == nil {
			return publicationTime(n)
		}
		if t, err := time.Parse(time.RFC3339Nano, s); err == nil {
			return t.UnixMilli()
		}
		return nil
	}
	n := number(value)
	if value == nil || n < 0 || n != float64(int64(n)) {
		return nil
	}
	if n < 10000000000 {
		n *= 1000
	}
	if n > 9007199254740991 {
		return nil
	}
	return int64(n)
}
func foldText(value any) string {
	switch value := value.(type) {
	case string:
		return strings.ToLower(value)
	case []any:
		parts := []string{}
		for _, entry := range value {
			if part := foldText(entry); part != "" {
				parts = append(parts, part)
			}
		}
		return strings.Join(parts, "\n")
	case map[string]any:
		keys := []string{}
		for key := range value {
			keys = append(keys, key)
		}
		slices.Sort(keys)
		parts := []string{}
		for _, key := range keys {
			if part := foldText(value[key]); part != "" {
				parts = append(parts, part)
			}
		}
		return strings.Join(parts, "\n")
	}
	return ""
}

func storedValueFields(value any) map[string]string {
	serialized, ok := value.(json.RawMessage)
	if !ok {
		serialized = raw(value)
	}
	fields, _ := rawFields(serialized)
	result := map[string]string{}
	for _, field := range fields {
		var key string
		json.Unmarshal(field[0], &key)
		var value any
		json.Unmarshal(field[1], &value)
		if key == "info" && len(object(value)) > 0 {
			entries, _ := rawFields(field[1])
			ordered := []any{}
			for _, entry := range entries {
				var name string
				json.Unmarshal(entry[0], &name)
				ordered = append(ordered, []any{name, object(value)[name]})
			}
			result[key] = canonical(ordered)
		} else {
			result[key] = canonical(value)
		}
	}
	return result
}
