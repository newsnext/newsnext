package server

import (
	"context"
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
func (d *Database) logicalKeys(ctx context.Context, cards []scopedCard) ([]string, error) {
	rows, err := d.history.QueryContext(ctx, "SELECT request_key,stream_key FROM collection_bindings")
	if err != nil {
		return nil, err
	}
	bindings := map[string]string{}
	for rows.Next() {
		var request, stream string
		if err := rows.Scan(&request, &stream); err != nil {
			rows.Close()
			return nil, err
		}
		bindings[request] = stream
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, err
	}
	rows, err = d.history.QueryContext(ctx, "SELECT worker_id,feed_id,feed_version,params_json FROM history_datasets")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	params := map[string]any{}
	for rows.Next() {
		var scope, feed, serialized string
		var version int
		if err := rows.Scan(&scope, &feed, &version, &serialized); err != nil {
			return nil, err
		}
		var value any
		if json.Unmarshal([]byte(serialized), &value) != nil {
			return nil, fmt.Errorf("Invalid stored parameters")
		}
		params[fingerprint("stream", []any{scope, feed, version, value})] = value
	}
	keys := []string{}
	for _, card := range cards {
		requested := object(card.Card.Patch["params"])
		resolved := any(requested)
		if value, ok := params[bindings[requestKey(card.Card.HistoryScopeID, card.Card.FeedID, requested)]]; ok {
			resolved = value
		}
		keys = append(keys, requestKey(card.Card.HistoryScopeID, card.Card.FeedID, resolved))
	}
	return keys, rows.Err()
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
	keys, err := d.logicalKeys(ctx, cards)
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
	keyword := strings.ToLower(strings.TrimSpace(text(input["keyword"])))
	column := "title_folded"
	if boolean(input["fullText"]) {
		column = "text_folded"
	}
	conditions := []string{"instr(i." + column + ",?)>0"}
	args = append(args, keyword)
	if len(unique) > 1 && utf8.RuneCountInString(keyword) >= 3 && !strings.ContainsRune(keyword, 0) {
		conditions = append(conditions, "i.rowid IN (SELECT rowid FROM history_search_fts WHERE "+column+" MATCH ?)")
		args = append(args, `"`+strings.ReplaceAll(keyword, `"`, `""`)+`"`)
	}
	if input["from"] != nil {
		conditions = append(conditions, "i.published_at>=?")
		args = append(args, input["from"])
	}
	if input["to"] != nil {
		conditions = append(conditions, "i.published_at<=?")
		args = append(args, input["to"])
	}
	dedup, present := input["deduplicateBy"]
	partition := "scope_index,item_key"
	dedupSQL := "NULL"
	if present && dedup != nil {
		if dedup == "identity" {
			partition = "CASE WHEN substr(item_key,1,3)='id:' THEN logical_stream_key ELSE '' END,item_key"
		} else if dedup == "url" {
			partition = "url"
		} else {
			dedupSQL = "CASE WHEN json_type(i.value_json,?) IS NULL THEN NULL ELSE json_quote(json_extract(i.value_json,?)) END"
			path := "$." + canonical(text(dedup))
			args = append(args, path, path)
			partition = "CASE WHEN dedup_value IS NULL THEN scope_index END,CASE WHEN dedup_value IS NULL THEN url END,dedup_value"
		}
	}
	// Keep placeholder order in the SELECT before the WHERE arguments.
	selectArgs := []any{}
	if dedupSQL != "NULL" {
		selectArgs = append(selectArgs, args[len(args)-2:]...)
		args = args[:len(args)-2]
	}
	scopeArgCount := len(keys) * 2
	args = append(append(append([]any{}, args[:scopeArgCount]...), selectArgs...), args[scopeArgCount:]...)
	direction := "DESC"
	if input["descending"] == false {
		direction = "ASC"
	}
	ordering := "published_at " + direction + " NULLS LAST,observed_at DESC,scope_index,url"
	query := "WITH scope(logical_stream_key,scope_index) AS (VALUES " + strings.Join(scope, ",") + "), candidates AS (SELECT i.rowid search_id,i.logical_stream_key,i.url,i.item_key,i.published_at,i.observed_at,s.scope_index," + dedupSQL + " dedup_value FROM history_search_items i JOIN scope s ON s.logical_stream_key=i.logical_stream_key WHERE " + strings.Join(conditions, " AND ") + "), ranked AS (SELECT *,ROW_NUMBER() OVER(PARTITION BY " + partition + " ORDER BY " + ordering + ") duplicate_rank FROM candidates), page AS (SELECT * FROM ranked WHERE duplicate_rank=1 ORDER BY " + ordering + " LIMIT ? OFFSET ?) SELECT p.scope_index,i.value_json FROM page p JOIN history_search_items i ON i.rowid=p.search_id ORDER BY p." + strings.ReplaceAll(ordering, ",", ",p.")
	args = append(args, limit, offset)
	rows, err := d.history.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []any{}
	for rows.Next() {
		var index int
		var value string
		if err := rows.Scan(&index, &value); err != nil {
			return nil, err
		}
		if index < 0 || index >= len(cards) {
			return nil, fmt.Errorf("Invalid stored card scope")
		}
		card := cards[index]
		items = append(items, Object{"cardId": card.ID, "feedId": card.Card.FeedID, "metadata": card.Card.Patch["metadata"], "value": json.RawMessage(value)})
	}
	result["items"] = items
	return result, rows.Err()
}
