package server

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/MoeForge/moego/json"
	"github.com/MoeForge/moego/ojson"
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
		rows, err := d.history.QueryContext(ctx, "SELECT o.observed_at,o.feed_version,o.kind,m.value_json,s.item_count FROM history_observations o JOIN history_snapshots s ON s.id=o.snapshot_id LEFT JOIN history_metadata m ON m.id=o.metadata_id WHERE o.dataset_id=(SELECT dataset_key FROM history_datasets WHERE id=?) AND o.observed_at>=? AND o.observed_at<=? AND o.observed_at>? ORDER BY o.observed_at LIMIT ?", dataset.ID, from, to, cursor, limit+1)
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
	err = d.history.QueryRowContext(ctx, "SELECT feed_version,kind,m.value_json,snapshot_id,metric_snapshot_id FROM history_observations o LEFT JOIN history_metadata m ON m.id=o.metadata_id WHERE dataset_id=(SELECT dataset_key FROM history_datasets WHERE id=?) AND observed_at=?", datasetID, at).Scan(&version, &kind, &metadata, &snapshot, &metrics)
	if errors.Is(err, sql.ErrNoRows) {
		return result, nil
	}
	if err != nil {
		return nil, err
	}
	rows, err := d.history.QueryContext(ctx, "SELECT s.position,i.source_id,i.url,history_json(c.payload),m.value_json FROM history_snapshot_items s JOIN history_contents c ON c.id=s.content_id JOIN history_items i ON i.id=c.item_id LEFT JOIN history_metric_snapshot_items ms ON ms.snapshot_id=? AND ms.position=s.position LEFT JOIN history_metrics m ON m.id=ms.metric_id WHERE s.snapshot_id=? ORDER BY s.position", metrics, snapshot)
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
		value, err := restoreRetainedItem(content, url, stats)
		if err != nil {
			return nil, err
		}
		item := object(value)
		identity := Object{"sourceId": source, "url": item["url"]}
		if id := text(item["id"]); id != "" {
			identity["id"] = id
		}

		items = append(items, Object{"position": position, "identity": identity, "value": value})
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
			result[historyIdentityKey(object(entry["identity"]))] = entry
		}
		return result
	}
	previous, next := index(object(old["observation"])), index(object(current["observation"]))
	added, removed, moved, updated := []any{}, []any{}, []any{}, []any{}
	for _, item := range array(object(current["observation"])["items"]) {
		entry := object(item)
		key := historyIdentityKey(object(entry["identity"]))
		was, ok := previous[key]
		if !ok {
			added = append(added, entry)
			continue
		}
		if object(old["observation"])["kind"] == "ranking" && object(current["observation"])["kind"] == "ranking" && number(was["position"]) != number(entry["position"]) {
			moved = append(moved, Object{"identity": entry["identity"], "beforePosition": was["position"], "afterPosition": entry["position"]})
		}
		previousFields := storedValueFields(was["value"].(json.RawMessage))
		currentFields := storedValueFields(entry["value"].(json.RawMessage))
		keys := map[string]bool{}
		for key := range previousFields {
			keys[key] = true
		}
		for key := range currentFields {
			keys[key] = true
		}
		changed := []string{}
		for key := range keys {
			if previousFields[key] != currentFields[key] {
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
		if next[historyIdentityKey(object(entry["identity"]))] == nil {
			removed = append(removed, entry)
		}
	}
	result["diff"] = Object{"added": added, "missing": removed, "moved": moved, "updated": updated, "beforeObservedAt": before, "afterObservedAt": after}
	return result, nil
}

type rawField struct {
	name  string
	value json.RawMessage
}

func rawFields(value json.RawMessage) ([]rawField, error) {
	if !json.Valid(value) {
		return nil, fmt.Errorf("Invalid JSON object")
	}
	parsed := ojson.ParseBytes(value)
	if !parsed.IsObject() {
		return nil, fmt.Errorf("Expected JSON object")
	}
	result := []rawField{}
	parsed.ForEach(func(key, field ojson.Result) bool {
		result = append(result, rawField{name: key.Str, value: json.RawMessage(field.Raw)})
		return true
	})
	return result, nil
}

// Copy the fingerprinted fields from the original JSON to preserve number
// literals and information order without decoding the item a second time.
func contentValue(value json.RawMessage, retained Object) (json.RawMessage, []string, error) {
	fields, err := rawFields(value)
	if err != nil {
		return nil, nil, err
	}
	parts := []string{}
	info := []string{}
	for _, field := range fields {
		key := field.name
		if _, keep := retained[key]; !keep {
			continue
		}
		parts = append(parts, string(raw(key))+":"+string(field.value))
		if key == "info" {
			entries, _ := rawFields(field.value)
			for _, entry := range entries {
				info = append(info, entry.name)
			}
		}
	}
	return json.RawMessage("{" + strings.Join(parts, ",") + "}"), info, nil
}

// URL-only items store their link in the identity row. Explicit-ID items keep
// each observed link in the content version so link changes remain analyzable.
func restoreRetainedItem(content, url string, stats sql.NullString) (json.RawMessage, error) {
	if !json.Valid([]byte(content)) {
		return nil, fmt.Errorf("Invalid stored content")
	}
	fields := []string{}
	if text(object(json.RawMessage(content))["id"]) == "" {
		fields = append(fields, "\"url\":"+string(raw(url)))
	}
	if stats.Valid {
		fields = append(fields, "\"stats\":"+stats.String)
	}
	if len(fields) == 0 {
		return json.RawMessage(content), nil
	}
	prefix := strings.TrimSuffix(content, "}")
	if len(prefix) > 1 {
		prefix += ","
	}
	return json.RawMessage(prefix + strings.Join(fields, ",") + "}"), nil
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

func storedValueFields(value json.RawMessage) map[string]string {
	fields, _ := rawFields(value)
	result := map[string]string{}
	for _, field := range fields {
		key := field.name
		var value any
		json.Unmarshal(field.value, &value)
		if key == "info" && len(object(value)) > 0 {
			entries, _ := rawFields(field.value)
			ordered := []any{}
			for _, entry := range entries {
				ordered = append(ordered, []any{entry.name, object(value)[entry.name]})
			}
			result[key] = canonical(ordered)
		} else {
			result[key] = canonical(value)
		}
	}
	return result
}
