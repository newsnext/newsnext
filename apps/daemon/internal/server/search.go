package server

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/MoeForge/moego/json"
)

type scopedCard struct {
	ID   string
	Card Card
}

func scopedCards(data ApplicationData, boardIDs, cardIDs []string) ([]scopedCard, error) {
	boards, cards := map[string]bool{}, map[string]bool{}
	for _, id := range boardIDs {
		if _, ok := data.Boards[id]; !ok {
			return nil, invalid("Unknown Board scope")
		}
		boards[id] = true
	}
	for _, id := range cardIDs {
		if _, ok := data.LiveCards[id]; !ok {
			return nil, invalid("Unknown LiveCard scope")
		}
		cards[id] = true
	}
	result := []scopedCard{}
	for _, boardID := range data.BoardOrder {
		if len(boards) > 0 && !boards[boardID] {
			continue
		}
		for _, cardID := range data.Boards[boardID].Now.LiveCards {
			if len(cards) > 0 && !cards[cardID] {
				continue
			}
			result = append(result, scopedCard{cardID, data.LiveCards[cardID]})
		}
	}
	return result, nil
}

// History search and cleanup share the same dataset identity. A Feed version
// affects collection bindings but not the logical key of the search rows.
type historyDataset struct {
	id, scope, feed string
	version         int
	params          Object
}

func readHistoryDatasets(ctx context.Context, reader cardSnapshotReader) ([]historyDataset, error) {
	rows, err := reader.QueryContext(ctx, "SELECT id,worker_id,feed_id,feed_version,params_json FROM history_datasets")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var datasets []historyDataset
	for rows.Next() {
		var d historyDataset
		var serialized string
		if err := rows.Scan(&d.id, &d.scope, &d.feed, &d.version, &serialized); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(serialized), &d.params); err != nil {
			return nil, fmt.Errorf("Invalid stored parameters: %w", err)
		}
		datasets = append(datasets, d)
	}
	return datasets, rows.Err()
}

func (d historyDataset) logicalKey() string { return requestKey(d.scope, d.feed, d.params) }

func logicalKeys(ctx context.Context, reader cardSnapshotReader, datasets []historyDataset, cards []scopedCard) ([]string, error) {
	rows, err := reader.QueryContext(ctx, "SELECT request_key,stream_key FROM collection_bindings")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	bindings := map[string]string{}
	for rows.Next() {
		var request, stream string
		if err := rows.Scan(&request, &stream); err != nil {
			return nil, err
		}
		bindings[request] = stream
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	params := map[string]Object{}
	for _, d := range datasets {
		params[fingerprint("stream", []any{d.scope, d.feed, d.version, d.params})] = d.params
	}
	keys := []string{}
	for _, card := range cards {
		requested := object(card.Card.Patch["params"])
		resolved := requested
		if value, ok := params[bindings[requestKey(card.Card.HistoryScopeID, card.Card.FeedID, requested)]]; ok {
			resolved = value
		}
		keys = append(keys, requestKey(card.Card.HistoryScopeID, card.Card.FeedID, resolved))
	}
	return keys, nil
}

// Compact FTS stores column membership without positions. Use bounded
// three-rune probes for candidates and let instr verify the exact substring.
func trigramFilter(keyword string) string {
	runes := []rune(keyword)
	last := len(runes) - 3
	var probes []string
	for _, start := range []int{0, last / 2, last} {
		probe := `"` + strings.ReplaceAll(string(runes[start:start+3]), `"`, `""`) + `"`
		if len(probes) == 0 || probes[len(probes)-1] != probe {
			probes = append(probes, probe)
		}
	}
	return strings.Join(probes, " AND ")
}

func (d *Database) Search(ctx context.Context, cards []scopedCard, input Object) (Object, error) {
	limit := int(number(input["limit"]))
	if limit == 0 {
		limit = 50
	}
	if limit < 1 || limit > 500 {
		return nil, invalid("History search limit must be 1–500")
	}
	offset := int64(number(input["offset"]))
	if offset < 0 {
		return nil, invalid("Invalid search cursor")
	}
	datasets, err := readHistoryDatasets(ctx, d.history)
	if err != nil {
		return nil, err
	}
	keys, err := logicalKeys(ctx, d.history, datasets, cards)
	if err != nil {
		return nil, err
	}
	result := Object{"items": []any{}}
	if len(keys) == 0 {
		return result, nil
	}
	scope, args := []string{}, []any{}
	unique := map[string]bool{}
	for index, key := range keys {
		scope = append(scope, "(?,?)")
		args = append(args, key, index)
		unique[key] = true
	}
	partition := "scope_index,item_key"
	identityColumns := "i.stream_id,i.item_key,"
	dedupSQL := "NULL"
	dedupJoin := ""
	var fieldArgs []any
	materialize := ""
	if dedup := input["deduplicateBy"]; dedup != nil {
		if dedup == "identity" {
			partition = "CASE WHEN substr(item_key,1,3)='id:' THEN stream_id ELSE '' END,item_key"
		} else if dedup == "url" {
			// Latest-by-URL can rank from the covering time index. Read full rows only for the final page.
			identityColumns = ""
			partition = "url"
		} else {
			// Only custom fields need a document lookup before pagination.
			field := text(dedup)
			path := "$." + field
			if field == "stats" || strings.HasPrefix(field, "stats.") || strings.HasPrefix(field, "stats[") {
				path = "$" + strings.TrimPrefix(field, "stats")
				identityColumns = "i.metric_id,"
				dedupJoin = " LEFT JOIN history_metrics v ON v.id=f.metric_id"
				dedupSQL = "CASE WHEN json_type(v.value_json,?) IS NULL THEN NULL ELSE json_quote(json_extract(v.value_json,?)) END"
			} else {
				// Preserve the difference between JSON null and an absent field.
				// Materialize the key and evaluate decompression once per candidate.
				identityColumns = ""
				materialize = "MATERIALIZED "
				dedupJoin = " JOIN history_search_items i ON i.id=f.search_id JOIN history_contents v ON v.id=i.content_id"
				dedupSQL = `(SELECT CASE WHEN json_type(doc,?) IS NULL THEN NULL ELSE json_quote(json_extract(doc,?)) END
 FROM (SELECT history_json(v.payload) AS doc LIMIT 1))`
			}
			fieldArgs = []any{path, path}
			partition = "CASE WHEN dedup_value IS NULL THEN scope_index END,CASE WHEN dedup_value IS NULL THEN url END,dedup_value"
		}
	}
	keyword := strings.ToLower(strings.TrimSpace(text(input["keyword"])))
	column := "title_folded"
	if boolean(input["fullText"]) {
		column = "text_folded"
	}
	conditions := []string{}
	if keyword != "" {
		conditions = append(conditions, "instr(i."+column+",?)>0")
		args = append(args, keyword)
	}
	// Titles use the covering scan index. The full-text index only supplies
	// candidate row IDs. instr above still checks the exact substring.
	if column == "text_folded" && len(unique) > 1 && utf8.RuneCountInString(keyword) >= 3 && !strings.ContainsRune(keyword, 0) {
		conditions = append(conditions, "i.rowid IN (SELECT rowid FROM history_search_fts WHERE history_search_fts MATCH ?)")
		args = append(args, trigramFilter(keyword))
	}
	if input["from"] != nil {
		conditions = append(conditions, "i.published_at>=?")
		args = append(args, input["from"])
	}
	if input["to"] != nil {
		conditions = append(conditions, "i.published_at<=?")
		args = append(args, input["to"])
	}
	direction := "DESC"
	if input["descending"] == false {
		direction = "ASC"
	}
	ordering := "published_at " + direction + " NULLS LAST,observed_at DESC,scope_index,url,search_id"
	where := ""
	if len(conditions) > 0 {
		where = " WHERE " + strings.Join(conditions, " AND ")
	}
	// Rank an ordered prefix first for custom content fields. Once it
	// contains a full page, later rows cannot change the first occurrence of
	// any selected key. Retry without the bound if too many rows collapse.
	prefix := ""
	if materialize != "" && offset <= 1000-int64(limit) {
		prefix = fmt.Sprintf(" ORDER BY %s LIMIT %d", ordering, 4*(offset+int64(limit)))
	}
	args = append(args, fieldArgs...)
	args = append(args, limit, offset)
	for {
		query := `WITH scope(logical_stream_key,scope_index) AS (VALUES ` + strings.Join(scope, ",") + `),
    filtered AS (
      SELECT i.rowid search_id,` + identityColumns + `i.url,i.published_at,i.observed_at,s.scope_index
      FROM history_search_items i JOIN history_streams h ON h.id=i.stream_id JOIN scope s ON s.logical_stream_key=h.logical_stream_key` + where + prefix + `
    ), candidates AS ` + materialize + `(
      SELECT f.*,` + dedupSQL + ` dedup_value FROM filtered f ` + dedupJoin + `
    ), ranked AS (
      SELECT *,ROW_NUMBER() OVER(PARTITION BY ` + partition + ` ORDER BY ` + ordering + `) duplicate_rank FROM candidates
    ), page AS (
      SELECT * FROM ranked WHERE duplicate_rank=1 ORDER BY ` + ordering + ` LIMIT ? OFFSET ?
    )
    SELECT p.scope_index,history_json(c.payload),i.url,m.value_json FROM page p
    JOIN history_search_items i ON i.id=p.search_id
    JOIN history_contents c ON c.id=i.content_id
    LEFT JOIN history_metrics m ON m.id=i.metric_id
    ORDER BY p.` + strings.ReplaceAll(ordering, ",", ",p.")
		items, err := d.searchPage(ctx, query, args, cards)
		if err != nil {
			return nil, err
		}
		if prefix != "" && len(items) < limit {
			prefix = ""
			continue
		}
		result["items"] = items
		return result, nil
	}
}

func (d *Database) searchPage(ctx context.Context, query string, args []any, cards []scopedCard) ([]any, error) {
	rows, err := d.history.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []any{}
	for rows.Next() {
		var index int
		var content, url string
		var stats sql.NullString
		if err := rows.Scan(&index, &content, &url, &stats); err != nil {
			return nil, err
		}
		if index < 0 || index >= len(cards) {
			return nil, fmt.Errorf("Invalid stored card scope")
		}
		value, err := restoreRetainedItem(content, url, stats)
		if err != nil {
			return nil, err
		}
		card := cards[index]
		items = append(items, Object{"cardId": card.ID, "feedId": card.Card.FeedID, "metadata": card.Card.Patch["metadata"], "value": value})
	}
	return items, rows.Err()
}
