package server

import (
	"context"
	"database/sql"
	"fmt"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/MoeForge/moego/json"
)

type scopedCard struct {
	ID   string
	Card Card
}

// Workspace mutations publish a new State. History only reads the selected
// placements and rules, so it need not clone unrelated cards or Widgets.
func (w *Workspace) historyScope(input Object) ([]scopedCard, newsRules, error) {
	boardIDs, cardIDs := stringArray(input["boardIds"]), stringArray(input["cardIds"])
	// Omission selects all. An empty selection must never broaden a query.
	if input["cardIds"] != nil && len(cardIDs) == 0 || input["boardIds"] != nil && len(boardIDs) == 0 {
		return nil, newsRules{}, nil
	}
	w.mu.RLock()
	data, rules := w.state.Data, w.rules
	w.mu.RUnlock()
	cards, err := scopedCards(data, boardIDs, cardIDs)
	return cards, rules, err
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

func readHistoryDatasets(ctx context.Context, reader cardSnapshotReader, cards ...scopedCard) ([]historyDataset, error) {
	query := "SELECT id,worker_id,feed_id,feed_version,params_json FROM history_datasets"
	var args []any
	if len(cards) > 0 {
		scopes := make([][2]string, len(cards))
		for i, c := range cards {
			scopes[i] = [2]string{c.Card.HistoryScopeID, c.Card.FeedID}
		}
		query += " WHERE (worker_id,feed_id) IN (SELECT value->>0,value->>1 FROM json_each(?))"
		args = append(args, string(raw(scopes)))
	}
	rows, err := reader.QueryContext(ctx, query, args...)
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

func resolveCardKeys(ctx context.Context, reader cardSnapshotReader, datasets []historyDataset, cards []scopedCard, readProjections bool) ([]string, error) {
	keys := make([]string, len(cards))
	if len(cards) == 0 {
		return keys, nil
	}
	for i, c := range cards {
		keys[i] = requestKey(c.Card.HistoryScopeID, c.Card.FeedID, object(c.Card.Patch["params"]))
	}
	rows, err := reader.QueryContext(ctx, "SELECT request_key,stream_key FROM collection_bindings WHERE request_key IN (SELECT value FROM json_each(?))", string(raw(keys)))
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
	// Even when reading a single old dataset, the request's binding can point
	// at a newer Feed version that supplied the same default parameters.
	// Storage already supplies the datasets and checks card projections
	// alongside their current Feed definitions when it resolves titles.
	if datasets == nil && readProjections {
		datasets, err = readHistoryDatasets(ctx, reader, cards...)
		if err != nil {
			return nil, err
		}
	}
	streams := make(map[string]historyDataset, len(bindings))
	parameterized := map[[2]string]bool{}
	for _, d := range datasets {
		if len(bindings) > 0 {
			streams[fingerprint("stream", []any{d.scope, d.feed, d.version, d.params})] = d
		}
		if readProjections && len(d.params) > 0 {
			parameterized[[2]string{d.scope, d.feed}] = true
		}
	}
	var missing []string
	unbound := map[string]Card{}
	positions := map[string]int{}
	for i, c := range cards {
		if d, ok := streams[bindings[keys[i]]]; ok && d.scope == c.Card.HistoryScopeID && d.feed == c.Card.FeedID {
			keys[i] = d.logicalKey()
		} else if parameterized[[2]string{c.Card.HistoryScopeID, c.Card.FeedID}] {
			missing = append(missing, c.ID)
			unbound[c.ID] = c.Card
			positions[c.ID] = i
		}
	}
	// Manual refreshes save the normalized parameters even without an
	// automatic collection binding. Ignore stale snapshots after card edits.
	for batch := range slices.Chunk(missing, 100) {
		snapshots, err := cardSnapshots(ctx, reader, batch, unbound, true)
		if err != nil {
			return nil, err
		}
		for id, saved := range snapshots {
			card := unbound[id]
			if matches, _ := saved.matchesCard(ctx, card, nil, nil); matches {
				keys[positions[id]] = requestKey(card.HistoryScopeID, card.FeedID, saved.Params)
			}
		}
	}
	return keys, ctx.Err()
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

// A refresh updates observed_at even for unchanged articles. Use the stable
// search row ID to break publication ties and exclude later inserts.
type searchCursor struct {
	MaxID     int64  `json:"maxId"`
	Published *int64 `json:"published"`
	ID        int64  `json:"id"`
	Scope     int    `json:"scope"`
}

func (d *Database) search(ctx context.Context, cards []scopedCard, input Object, filters map[string]*itemFilter) (Object, error) {
	var cursor searchCursor
	if token, ok := input["cursor"]; ok {
		if json.Unmarshal([]byte(text(token)), &cursor) != nil || cursor.ID <= 0 || cursor.MaxID < cursor.ID || cursor.Scope < 0 {
			return nil, invalid("Invalid search cursor")
		}
	} else if len(cards) != 0 {
		if err := d.history.QueryRowContext(ctx, "SELECT coalesce(max(id),0) FROM history_search_items").Scan(&cursor.MaxID); err != nil {
			return nil, err
		}
	}
	return d.searchItems(ctx, cards, input, filters, &cursor)
}

// Declarative Widget queries take one batch without a cursor.
func (d *Database) searchItems(ctx context.Context, cards []scopedCard, input Object, filters map[string]*itemFilter, cursor *searchCursor) (Object, error) {
	limit := int(number(input["limit"]))
	if limit == 0 {
		limit = 50
	}
	if limit < 1 || limit > 500 {
		return nil, invalid("History search limit must be 1–500")
	}
	result := Object{"items": []any{}}
	dedup := input["deduplicateBy"]
	if cursor != nil {
		result["hasMore"] = false
		limit++ // Look ahead one visible item.
	}
	keys, err := resolveCardKeys(ctx, d.history, nil, cards, true)
	if err != nil {
		return nil, err
	}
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
	if dedup != nil {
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
	if input["searchIn"] == "fullText" {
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
	direction, compare := "DESC", "<"
	if input["direction"] == "asc" {
		direction, compare = "ASC", ">"
	}
	ordering := "published_at " + direction + " NULLS LAST,"
	if cursor == nil {
		ordering += "observed_at DESC,scope_index,url,search_id"
	} else {
		ordering += "search_id DESC,scope_index"
		conditions = append(conditions, "i.id<=?")
		args = append(args, cursor.MaxID)
	}
	where := ""
	if len(conditions) > 0 {
		where = " WHERE " + strings.Join(conditions, " AND ")
	}
	// Rank an ordered prefix first. Later rows cannot change the first
	// visible occurrence of a key once a full page has been found.
	var bound int64
	if len(filters) > 0 || materialize != "" && (cursor == nil || cursor.ID == 0) {
		bound = 4 * int64(limit)
	}
	args = append(args, fieldArgs...)
	rank := "ROW_NUMBER() OVER(PARTITION BY " + partition + " ORDER BY " + ordering + ")"
	// Apply the cursor after ranking. Otherwise a duplicate from an earlier
	// page could become the first occurrence of its key on this page.
	after := "1"
	if cursor != nil && cursor.ID != 0 {
		tie := "(search_id,-scope_index)<(?,?)"
		if cursor.Published == nil {
			after = "published_at IS NULL AND " + tie
		} else {
			after = "published_at IS NULL OR published_at" + compare + "? OR (published_at=? AND " + tie + ")"
			args = append(args, *cursor.Published, *cursor.Published)
		}
		args = append(args, cursor.ID, -cursor.Scope)
	}
	page := " WHERE duplicate_rank=1 AND after_cursor ORDER BY " + ordering + " LIMIT ?"
	if len(filters) > 0 {
		// Keep alternate owners of the same item until their rules have been
		// applied. Dense ranks give equal keys the same group even for custom fields.
		rank = "DENSE_RANK() OVER(ORDER BY " + partition + ")"
		page = ""
	} else {
		args = append(args, limit)
	}
	for {
		prefix := ""
		if bound > 0 {
			prefix = fmt.Sprintf(" ORDER BY %s LIMIT %d", ordering, bound)
		}
		query := `WITH scope(logical_stream_key,scope_index) AS (VALUES ` + strings.Join(scope, ",") + `),
    filtered AS (
      SELECT i.rowid search_id,` + identityColumns + `i.url,i.published_at,i.observed_at,s.scope_index
      FROM history_search_items i JOIN history_streams h ON h.id=i.stream_id JOIN scope s ON s.logical_stream_key=h.logical_stream_key` + where + prefix + `
    ), candidates AS ` + materialize + `(
      SELECT f.*,` + dedupSQL + ` dedup_value FROM filtered f ` + dedupJoin + `
    ), ranked AS (
      SELECT *,` + rank + ` duplicate_rank, (` + after + `) after_cursor FROM candidates
    ), page AS (
      SELECT * FROM ranked` + page + `
    )
    SELECT p.scope_index,history_json(c.payload),i.url,m.value_json,p.duplicate_rank,p.after_cursor,p.published_at,p.search_id FROM page p
    JOIN history_search_items i ON i.id=p.search_id
    JOIN history_contents c ON c.id=i.content_id
    LEFT JOIN history_metrics m ON m.id=i.metric_id
    ORDER BY p.` + strings.ReplaceAll(ordering, ",", ",p.")
		var next searchCursor
		items, scanned, err := d.searchPage(ctx, query, args, cards, filters, &next, limit)
		if err != nil {
			return nil, err
		}
		if bound > 0 && len(items) < limit && (len(filters) == 0 || scanned == bound) {
			// An unusually high match rate shouldn't force an immediate
			// decompression of every historical candidate.
			if len(filters) > 0 && bound < 4096 {
				bound *= 4
			} else {
				bound = 0
			}
			continue
		}
		if cursor != nil && len(items) == limit {
			items = items[:limit-1]
			next.MaxID = cursor.MaxID
			result["hasMore"] = true
			result["nextCursor"] = string(raw(next))
		}
		result["items"] = items
		return result, nil
	}
}

func (d *Database) searchPage(ctx context.Context, query string, args []any, cards []scopedCard, filters map[string]*itemFilter, next *searchCursor, limit int) ([]any, int64, error) {
	rows, err := d.history.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	items := []any{}
	seen := map[int64]bool{}
	var scanned int64
	for rows.Next() {
		scanned++
		var group int64
		var index int
		var content, url string
		var stats sql.NullString
		var after bool
		var id int64
		var published *int64
		if err := rows.Scan(&index, &content, &url, &stats, &group, &after, &published, &id); err != nil {
			return nil, 0, err
		}
		if index < 0 || index >= len(cards) {
			return nil, 0, fmt.Errorf("Invalid stored card scope")
		}
		if len(filters) > 0 {
			if seen[group] {
				continue
			}
			if f := filters[cards[index].ID]; f != nil && f.blocks(object(json.RawMessage(content))) {
				continue
			}
			seen[group] = true
		}
		if !after {
			continue
		}
		value, err := restoreRetainedItem(content, url, stats)
		if err != nil {
			return nil, 0, err
		}
		card := cards[index]
		items = append(items, Object{"cardId": card.ID, "feedId": card.Card.FeedID, "metadata": card.Card.Patch["metadata"], "value": value})
		if len(items) == limit {
			break
		}
		next.ID, next.Scope, next.Published = id, index, published
	}
	return items, scanned, rows.Err()
}
