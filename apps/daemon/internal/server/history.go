package server

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/MoeForge/moego/json"
	"github.com/MoeForge/moego/ojson"
)

type Dataset struct {
	CardIDs          []string        `json:"cardIds,omitempty"`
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

// A card can span Feed versions. Multiple cards can also share one stream.
// Resolve bindings and saved parameters once per page, before applying the limit.
func (s *Server) datasetCards(ctx context.Context, ids []string) (map[string][]string, error) {
	if len(ids) == 0 {
		return map[string][]string{}, nil
	}
	selected := s.workspace.readSummaryCards(ids)
	cards := make([]scopedCard, len(ids))
	for i, id := range ids {
		card, ok := selected[id]
		if !ok {
			return nil, invalid("Unknown LiveCard scope")
		}
		cards[i] = scopedCard{id, card}
	}
	return datasetOwners(ctx, s.database.history, cards)
}

func datasetOwners(ctx context.Context, reader cardSnapshotReader, cards []scopedCard) (map[string][]string, error) {
	if len(cards) == 0 {
		return nil, nil
	}
	datasets, err := readHistoryDatasets(ctx, reader, cards...)
	if err != nil || len(datasets) == 0 {
		return nil, err
	}
	keys, err := resolveCardKeys(ctx, reader, datasets, cards, true)
	if err != nil {
		return nil, err
	}
	matched := map[string][]string{}
	for i, key := range keys {
		matched[key] = append(matched[key], cards[i].ID)
	}
	owners := map[string][]string{}
	for _, dataset := range datasets {
		if group := matched[dataset.logicalKey()]; len(group) > 0 {
			owners[dataset.id] = group
		}
	}
	return owners, nil
}

func (s *Server) queryHistory(ctx context.Context, input Object) (Object, error) {
	d := s.database
	limit := 50
	if input["limit"] != nil {
		limit = int(number(input["limit"]))
	}
	var dataset *Dataset
	var blocked func(Object) bool
	timestampsOnly := input["type"] == "observations" && ctx.Value(historyExportPageKey{}) == true
	if input["type"] != "datasets" {
		var err error
		dataset, err = d.dataset(ctx, text(input["datasetId"]))
		if err != nil {
			return nil, err
		}
		if rules := s.newsRules(); !timestampsOnly && dataset != nil && len(rules.entries) > 0 {
			blocked, err = s.historyBlocker(ctx, dataset, rules)
			if err != nil {
				return nil, err
			}
		}
	}
	switch input["type"] {
	case "datasets":
		conditions, args := []string{}, []any{}
		var owners map[string][]string
		if ids, ok := input["cardIds"]; ok {
			var err error
			owners, err = s.datasetCards(ctx, stringArray(ids))
			if err != nil {
				return nil, err
			}
			if len(owners) == 0 {
				return Object{"datasets": []Dataset{}, "hasMore": false}, nil
			}
			conditions = append(conditions, "id IN (SELECT key FROM json_each(?))")
			args = append(args, string(raw(owners)))
		}
		if input["from"] != nil || input["to"] != nil {
			start, end := int64(0), int64(1<<53-1)
			if input["from"] != nil {
				start = int64(number(input["from"]))
			}
			if input["to"] != nil {
				end = int64(number(input["to"]))
			}
			conditions = append(conditions, "EXISTS (SELECT 1 FROM history_observations WHERE dataset_id=history_datasets.dataset_key AND observed_at BETWEEN ? AND ?)")
			args = append(args, start, end)
		}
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
			item.CardIDs = owners[item.ID]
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
		query := "SELECT o.observed_at FROM history_observations o"
		if timestampsOnly {
			// Bound the first page too if another refresh committed after lookup.
			to = min(to, dataset.LastObservedAt)
		} else {
			query = `SELECT o.observed_at,o.feed_version,o.kind,m.value_json,s.item_count,s.id
				FROM history_observations o JOIN history_snapshots s ON s.id=o.snapshot_id
				LEFT JOIN history_metadata m ON m.id=o.metadata_id`
		}
		query += ` WHERE o.dataset_id=(SELECT dataset_key FROM history_datasets WHERE id=?)
			AND o.observed_at>=? AND o.observed_at<=? AND o.observed_at>? ORDER BY o.observed_at LIMIT ?`
		// Keep the page and its visible counts on the same side of any pruning.
		tx, err := d.history.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
		if err != nil {
			return nil, err
		}
		defer tx.Rollback()
		rows, err := tx.QueryContext(ctx, query, dataset.ID, from, to, cursor, limit+1)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		items := []any{}
		var snapshots []int64
		for rows.Next() {
			var timestamp int64
			if timestampsOnly {
				if err := rows.Scan(&timestamp); err != nil {
					return nil, err
				}
				items = append(items, Object{"observedAt": timestamp})
				continue
			}
			var version, count int
			var kind string
			var metadata sql.NullString
			var snapshotID int64
			if err := rows.Scan(&timestamp, &version, &kind, &metadata, &count, &snapshotID); err != nil {
				return nil, err
			}
			if blocked != nil {
				snapshots = append(snapshots, snapshotID)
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
		if blocked != nil && len(items) > 0 {
			if err := filterObservationCounts(ctx, tx, items, snapshots[:len(items)], blocked); err != nil {
				return nil, err
			}
		}
		result["observations"] = items
		return result, nil
	case "get":
		return d.observation(ctx, dataset, int64(number(input["observedAt"])), blocked)
	case "compare":
		return d.compare(ctx, dataset, int64(number(input["before"])), int64(number(input["after"])), blocked)
	default:
		return nil, invalid("Unknown history query type")
	}
}

func filterObservationCounts(ctx context.Context, tx *sql.Tx, items []any, ids []int64, blocked func(Object) bool) error {
	// Group only integer references before decoding. Repeated snapshot IDs in
	// one group are distinct occurrences and each counts toward its snapshot.
	rows, err := tx.QueryContext(ctx, `WITH refs AS (
		SELECT content_id,json_group_array(snapshot_id) AS snapshots FROM history_snapshot_items
		WHERE snapshot_id IN (SELECT value FROM json_each(?)) GROUP BY content_id
	)
	SELECT refs.snapshots,history_json(c.payload) FROM refs JOIN history_contents c ON c.id=refs.content_id`, string(raw(ids)))
	if err != nil {
		return err
	}
	defer rows.Close()
	counts := map[int64]int{}
	for rows.Next() {
		var snapshots, content []byte
		if err := rows.Scan(&snapshots, &content); err != nil {
			return err
		}
		var item Object
		if err := json.Unmarshal(content, &item); err != nil {
			return err
		}
		if blocked(item) {
			continue
		}
		var occurrences []int64
		if err := json.Unmarshal(snapshots, &occurrences); err != nil {
			return err
		}
		for _, id := range occurrences {
			counts[id]++
		}
	}
	for i, item := range items {
		object(item)["itemCount"] = counts[ids[i]]
	}
	return rows.Err()
}

func (d *Database) observation(ctx context.Context, dataset *Dataset, at int64, blocked func(Object) bool) (Object, error) {
	tx, err := d.history.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	result := Object{"completeness": completeness()}
	if dataset != nil {
		result["dataset"] = dataset
		observation, err := readObservation(ctx, tx, dataset.ID, at, blocked)
		if err != nil {
			return nil, err
		}
		if observation != nil {
			result["observation"] = observation
		}
	}
	return result, nil
}

type observationRecord struct {
	version           int
	at                int64
	kind              string
	metadata          sql.NullString
	snapshot, metrics int64
}

func (r observationRecord) value(items []any) Object {
	result := Object{"items": items, "kind": r.kind, "observedAt": r.at, "feedVersion": r.version}
	if r.metadata.Valid {
		result["metadata"] = json.RawMessage(r.metadata.String)
	}
	return result
}

func readObservation(ctx context.Context, tx *sql.Tx, datasetID string, at int64, blocked func(Object) bool) (Object, error) {
	r := observationRecord{at: at}
	err := tx.QueryRowContext(ctx, `SELECT feed_version,kind,m.value_json,snapshot_id,metric_snapshot_id
        FROM history_observations o LEFT JOIN history_metadata m ON m.id=o.metadata_id
        WHERE dataset_id=(SELECT dataset_key FROM history_datasets WHERE id=?) AND observed_at=?`, datasetID, at).Scan(&r.version, &r.kind, &r.metadata, &r.snapshot, &r.metrics)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	batch := []snapshotRead{{snapshot: r.snapshot, metrics: r.metrics, blocked: blocked}}
	if err := readSnapshotItems(ctx, tx, batch); err != nil {
		return nil, err
	}
	return r.value(batch[0].items), nil
}

type snapshotRead struct {
	snapshot, metrics int64
	blocked           func(Object) bool
	items             []any
}

func readSnapshotItems(ctx context.Context, tx *sql.Tx, batch []snapshotRead) error {
	if len(batch) == 0 {
		return nil
	}
	refs := make([][2]int64, len(batch))
	for i, r := range batch {
		refs[i] = [2]int64{r.snapshot, r.metrics}
		batch[i].items = []any{}
	}
	rows, err := tx.QueryContext(ctx, `WITH selected(idx,snapshot,metrics) AS MATERIALIZED (
        SELECT key,value->>0,value->>1 FROM json_each(?)
    ) SELECT selected.idx,s.position,i.source_id,coalesce(c.observed_id,''),coalesce(c.observed_url,i.url),history_json(c.payload),m.value_json
        FROM selected CROSS JOIN history_snapshot_items s ON s.snapshot_id=selected.snapshot
        JOIN history_contents c ON c.id=s.content_id
        JOIN history_items i ON i.id=c.item_id
        LEFT JOIN history_metric_snapshot_items ms ON ms.snapshot_id=selected.metrics AND ms.position=s.position
        LEFT JOIN history_metrics m ON m.id=ms.metric_id
        ORDER BY selected.idx,s.position`, string(raw(refs)))
	if err != nil {
		return err
	}
	defer rows.Close()
	var idx, position int
	var source, id, url, content string
	var stats sql.NullString
	for rows.Next() {
		if err := rows.Scan(&idx, &position, &source, &id, &url, &content, &stats); err != nil {
			return err
		}
		read := &batch[idx]
		value, err := restoreRetainedItem(content, url, stats)
		if err != nil {
			return err
		}
		if read.blocked != nil && read.blocked(object(value)) {
			continue
		}
		identity := Object{"sourceId": source, "url": url}
		if id != "" {
			identity["id"] = id
		}
		read.items = append(read.items, Object{"position": position, "identity": identity, "value": value})
	}
	return rows.Err()
}

func (d *Database) compare(ctx context.Context, dataset *Dataset, before, after int64, blocked func(Object) bool) (Object, error) {
	if before > after {
		return nil, invalid("before must not exceed after")
	}
	tx, err := d.history.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	var old, current Object
	if dataset != nil {
		old, err = readObservation(ctx, tx, dataset.ID, before, blocked)
		if err != nil {
			return nil, err
		}
		current = old
		if before != after {
			current, err = readObservation(ctx, tx, dataset.ID, after, blocked)
			if err != nil {
				return nil, err
			}
		}
	}
	warnings := []string{}
	if old == nil {
		warnings = append(warnings, fmt.Sprintf("Before observation %d is unavailable", before))
	}
	if current == nil {
		warnings = append(warnings, fmt.Sprintf("After observation %d is unavailable", after))
	}
	result := Object{"completeness": Object{"complete": len(warnings) == 0, "warnings": warnings}}
	if dataset != nil {
		result["dataset"] = dataset
	}
	if len(warnings) > 0 {
		return result, nil
	}
	result["diff"] = diffObservations(old, current)
	return result, nil
}

func diffObservations(earlier, later Object) Object {
	ranking := earlier["kind"] == "ranking" && later["kind"] == "ranking"
	// An observation preserves every occurrence. Diffs compare each identity
	// once, at the first visible position on each side.
	previous := make(map[historyItemKey]Object, len(array(earlier["items"])))
	order := make([]historyItemKey, 0, len(array(earlier["items"])))
	for _, item := range array(earlier["items"]) {
		entry := object(item)
		key := historyIdentityKey(object(entry["identity"]))
		if previous[key] == nil {
			previous[key] = entry
			order = append(order, key)
		}
	}
	seen := make(map[historyItemKey]bool, len(array(later["items"])))
	added, removed, moved, updated := []any{}, []any{}, []any{}, []any{}
	for _, item := range array(later["items"]) {
		entry := object(item)
		key := historyIdentityKey(object(entry["identity"]))
		if seen[key] {
			continue
		}
		seen[key] = true
		was, ok := previous[key]
		if !ok {
			added = append(added, entry)
			continue
		}
		if ranking && was["position"] != entry["position"] {
			moved = append(moved, Object{"identity": entry["identity"], "beforePosition": was["position"], "afterPosition": entry["position"]})
		}
		// Rank lives outside the content. A move alone needs no field diff.
		from, to := was["value"].(json.RawMessage), entry["value"].(json.RawMessage)
		if bytes.Equal(from, to) {
			continue
		}
		changed := changedItemFields(from, to)
		if len(changed) > 0 {
			updated = append(updated, Object{"identity": entry["identity"], "before": was, "after": entry, "changedFields": changed})
		}
	}
	for _, key := range order {
		if !seen[key] {
			removed = append(removed, previous[key])
		}
	}
	return Object{"added": added, "missing": removed, "moved": moved, "updated": updated, "beforeObservedAt": earlier["observedAt"], "afterObservedAt": later["observedAt"]}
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
	var link json.RawMessage
	if !ojson.Get(content, "url").Exists() {
		link = raw(url)
	}
	if link == nil && !stats.Valid {
		return json.RawMessage(content), nil
	}
	// Allocate once for the retained fields and the separately stored URL and metrics.
	result := make(json.RawMessage, 0, len(content)+len(link)+len(stats.String)+18)
	result = append(result, strings.TrimSuffix(content, "}")...)
	if link != nil {
		if len(result) > 1 {
			result = append(result, ',')
		}
		result = append(result, `"url":`...)
		result = append(result, link...)
	}
	if stats.Valid {
		if len(result) > 1 {
			result = append(result, ',')
		}
		result = append(result, `"stats":`...)
		result = append(result, stats.String...)
	}
	return append(result, '}'), nil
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

// Retained values are already valid JSON. Decode only fields whose bytes
// differ, preserving semantic equality for objects and the display order of info.
func changedItemFields(before, after json.RawMessage) []string {
	previous := map[string]string{}
	ojson.ParseBytes(before).ForEach(func(key, field ojson.Result) bool {
		previous[key.Str] = field.Raw
		return true
	})
	var changed []string
	ojson.ParseBytes(after).ForEach(func(key, field ojson.Result) bool {
		old, ok := previous[key.Str]
		if !ok || old != field.Raw && comparableField(key.Str, old) != comparableField(key.Str, field.Raw) {
			changed = append(changed, key.Str)
		}
		delete(previous, key.Str)
		return true
	})
	for key := range previous {
		changed = append(changed, key)
	}
	slices.Sort(changed)
	return changed
}

func comparableField(key, encoded string) string {
	var value any
	json.Unmarshal([]byte(encoded), &value)
	if key != "info" || len(object(value)) == 0 {
		return canonical(value)
	}
	var ordered []any
	ojson.Parse(encoded).ForEach(func(k, _ ojson.Result) bool {
		ordered = append(ordered, []any{k.Str, object(value)[k.Str]})
		return true
	})
	return canonical(ordered)
}
