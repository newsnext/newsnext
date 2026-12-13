package server

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"strings"

	"github.com/MoeForge/moego/json"
)

type storageCounts map[string]int64

// Match the SDK feedText display of strings and named title entities.
func storageTitle(value any) string {
	if title, ok := value.(string); ok {
		return strings.TrimSpace(title)
	}
	var parts []string
	for _, part := range array(value) {
		name, ok := part.(string)
		if !ok {
			name = text(object(part)["name"])
		}
		if name = strings.TrimSpace(name); name != "" {
			parts = append(parts, name)
		}
	}
	return strings.Join(parts, " · ")
}

// Match the search scope and the card header. Different cards can share one
// logical stream, and its search records span multiple Feed versions.
func (s *Server) storageCardTitles(ctx context.Context, tx *sql.Tx, datasets []historyDataset, streams map[string]string) (map[string][]string, error) {
	data := s.workspace.readData()
	titles := map[string][]string{}
	cards, err := scopedCards(data, nil, nil)
	if err != nil || len(cards) == 0 {
		return titles, err
	}
	keys, err := logicalKeys(ctx, tx, datasets, cards)
	if err != nil {
		return nil, err
	}
	for offset := 0; offset < len(cards); offset += 100 {
		batch := cards[offset:min(offset+100, len(cards))]
		ids := make([]string, len(batch))
		for i, c := range batch {
			ids[i] = c.ID
		}
		snapshots, err := cardSnapshots(ctx, tx, ids, data.LiveCards, true)
		if err != nil {
			return nil, err
		}
		for i, c := range batch {
			card := c.Card
			key := keys[offset+i]
			definition, _ := s.readFeed(card.FeedID)
			var result *FeedResult
			if saved, ok := snapshots[c.ID]; ok {
				if matches, _ := matchesCardSnapshot(ctx, card, definition, saved.Result.Feed, saved.Params); matches {
					key = requestKey(card.HistoryScopeID, card.FeedID, saved.Params)
					result = &saved.Result
				}
			}
			if streams[key] == "" && definition != nil {
				if params, err := normalizeFeedParams(ctx, definition, object(card.Patch["params"])); err == nil {
					key = requestKey(card.HistoryScopeID, card.FeedID, params)
				}
			}
			if streams[key] != card.FeedID {
				continue
			}
			name := storageTitle(object(card.Patch["metadata"])["title"])
			if name == "" {
				metadata, err := resolveCardMetadata(ctx, card, definition, result)
				if err == nil {
					name = storageTitle(metadata["title"])
				}
				if name == "" {
					name = storageTitle(card.InitialMetadata["title"])
				}
			}
			if name == "" {
				name = card.FeedID
			}
			titles[key] = append(titles[key], name)
		}
	}
	return titles, ctx.Err()
}

// Catalog discovery includes plugin and single-file Sources even before
// their Feeds load. Never treat a load failure as proof of a missing file.
func missingStorageSource(src *Source) bool {
	if src == nil {
		return true
	}
	for _, path := range src.Paths {
		if _, err := os.Stat(path); !errors.Is(err, os.ErrNotExist) {
			return false
		}
	}
	return len(src.Paths) > 0
}

type storageLabels struct {
	titles           map[string]string
	missing, removed map[string]bool
}

// A cold catalog or a failed source load is not evidence of a removed Feed.
// Resolve only sources represented in the preview, once per source.
func (s *Server) storageLabels(ctx context.Context, streams map[string]string) (storageLabels, error) {
	labels := storageLabels{titles: map[string]string{}, missing: map[string]bool{}, removed: map[string]bool{}}
	if s.catalog == nil {
		return labels, nil
	}
	sources := map[string]*Source{}
	for _, feedID := range streams {
		if _, seen := labels.titles[feedID]; seen {
			continue
		}
		id, _, _ := strings.Cut(feedID, ":")
		if id != "rss" {
			src, seen := sources[id]
			if !seen {
				src = s.catalog.Source(id)
				if missingStorageSource(src) {
					labels.missing[id] = true
				} else if src.Feeds == nil && len(src.Paths) > 0 {
					if _, err := s.catalog.Resolve(ctx, id); err != nil {
						return labels, err
					}
					// Resolve returns nil for both empty and invalid definitions.
					src = s.catalog.Source(id)
				}
				sources[id] = src
				if src != nil {
					var def struct {
						Title string `json:"title"`
					}
					if json.Unmarshal(src.Definition, &def) == nil {
						labels.titles[id] = def.Title
					}
				}
			}
			if !labels.missing[id] && src != nil && len(src.Definition) > 0 && src.Feeds != nil && src.Feeds[feedID] == nil {
				labels.removed[feedID] = true
			}
		}
		feed, _ := s.readFeed(feedID)
		if labels.titles[id] == "" {
			labels.titles[id] = text(object(feed["source"])["title"])
		}
		title := storageTitle(object(feed["metadata"])["title"])
		if title == "" {
			title = storageTitle(feed["title"])
		}
		labels.titles[feedID] = title
	}
	return labels, nil
}

// Old histories have no deletion log. Recover the last collection title for
// unlinked streams without reading item bodies or exposing parameter values.
func storageHistoryTitles(ctx context.Context, tx *sql.Tx, owners map[string]string, cards map[string][]string, sizes map[string]storageCounts) (map[string]string, error) {
	ids := []string{}
	for dataset, key := range owners {
		if len(cards[key]) == 0 && sizes[key] != nil {
			ids = append(ids, dataset)
		}
	}
	titles := map[string]string{}
	if len(ids) == 0 {
		return titles, nil
	}
	rows, err := tx.QueryContext(ctx, `
 SELECT d.id,o.metadata_json FROM history_datasets d
 JOIN history_observations o ON o.dataset_id=d.id AND o.observed_at=d.last_observed_at
 WHERE d.id IN (SELECT value FROM json_each(?)) AND o.metadata_json IS NOT NULL
 ORDER BY d.last_observed_at DESC`, string(raw(ids)))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var metadata []byte
		if err := rows.Scan(&id, &metadata); err != nil {
			return nil, err
		}
		key := owners[id]
		if titles[key] == "" {
			titles[key] = storageTitle(object(json.RawMessage(metadata))["title"])
		}
	}
	return titles, rows.Err()
}

// Shared snapshots and index pages cannot be attributed exactly. Allocate the
// active pages proportionally, excluding observations kept by offline cards.
func (s *Server) storagePreview(ctx context.Context, span storageRange) (Object, error) {
	if span != (storageRange{}) && !span.valid() {
		return nil, invalid("Invalid storage range")
	}
	if s.database.readonly {
		return nil, fail("DATABASE_READ_ONLY", "Database is read-only")
	}
	if s.storageReady != nil {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-s.storageReady:
		}
		if s.storageErr != nil {
			return nil, s.storageErr
		}
	}
	tx, err := s.database.history.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	datasets, err := readHistoryDatasets(ctx, tx)
	if err != nil {
		return nil, err
	}
	owners, streams := map[string]string{}, map[string]string{}
	for _, d := range datasets {
		key := d.logicalKey()
		owners[d.id] = key
		streams[key] = d.feed
	}
	// Even an empty database retains its schema and B-tree roots. Card
	// snapshots also survive cleanup, independently of their observations.
	var size int64
	if err = tx.QueryRowContext(ctx, `SELECT max(0,
 page_size*(page_count-freelist_count-1-(SELECT count(*) FROM sqlite_schema WHERE rootpage>0))
 - (SELECT coalesce(sum(octet_length(snapshot_json)),0) FROM card_snapshots))
 FROM pragma_page_size,pragma_page_count,pragma_freelist_count`).Scan(&size); err != nil {
		return nil, err
	}
	stamp := now()
	weekStart, monthStart, quarterStart := stamp-7*dayMillis, stamp-30*dayMillis, stamp-90*dayMillis
	rows, err := tx.QueryContext(ctx, `
 SELECT kind,owner,sum(weight),sum(iif(hour<?,weight,0)),sum(iif(hour<?,weight,0)),sum(iif(hour<?,weight,0)),sum(original),sum(iif(hour>=? AND hour<?,weight,0))
 FROM (
 SELECT kind,owner,hour,weight,weight AS original FROM storage_hours_v1 WHERE kind!='ready'
 UNION ALL
 SELECT 'history_observations',dataset_id,observed_at/?,-(`+strings.ReplaceAll(observationWeight, "@", "o")+`),0
 FROM history_observations o WHERE id IN (SELECT observation_id FROM card_snapshots)
 ) GROUP BY kind,owner`, weekStart/storageHour, monthStart/storageHour, quarterStart/storageHour, span.start/storageHour, (span.end+storageHour-1)/storageHour, storageHour)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	sizes := map[string]storageCounts{}
	visible := map[string]string{}
	var total int64
	for rows.Next() {
		var kind, key string
		var all, week, month, quarter, original, custom int64
		if err = rows.Scan(&kind, &key, &all, &week, &month, &quarter, &original, &custom); err != nil {
			return nil, err
		}
		total += original
		id := owners[key]
		if kind == "history_search_items" {
			id = key
		}
		feedID := streams[id]
		if feedID == "" || all <= 0 {
			continue
		}
		if sizes[id] == nil {
			sizes[id] = storageCounts{}
			visible[id] = feedID
		}
		counts := sizes[id]
		counts["all"] += all
		counts["7"] += week
		counts["30"] += month
		counts["90"] += quarter
		counts["custom"] += custom
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	labels, err := s.storageLabels(ctx, visible)
	if err != nil {
		return nil, err
	}
	cardTitles, err := s.storageCardTitles(ctx, tx, datasets, streams)
	if err != nil {
		return nil, err
	}
	historyTitles, err := storageHistoryTitles(ctx, tx, owners, cardTitles, sizes)
	if err != nil {
		return nil, err
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	for _, counts := range sizes {
		for period, v := range counts {
			if v > 0 {
				counts[period] = max(1, int64(float64(v)/float64(max(1, total))*float64(size)))
			}
		}
	}
	var requests, all, week, month, quarter, custom int64
	if err = s.database.cache.QueryRowContext(ctx, `SELECT count(*),count(*) FILTER(WHERE read_at<?),count(*) FILTER(WHERE read_at<?),count(*) FILTER(WHERE read_at<?),count(*) FILTER(WHERE read_at>=? AND read_at<?) FROM read_items`, weekStart, monthStart, quarterStart, span.start, span.end).Scan(&all, &week, &month, &quarter, &custom); err != nil {
		return nil, err
	}
	if err = s.database.cache.QueryRowContext(ctx, "SELECT count(*) FROM cache_entries WHERE "+temporaryResponses).Scan(&requests); err != nil {
		return nil, err
	}
	return Object{
		"read":     storageCounts{"all": all, "7": week, "30": month, "90": quarter, "custom": custom},
		"requests": requests, "streams": sizes, "feedIds": streams,
		"cardTitles": cardTitles, "titles": labels.titles,
		"missingSources": labels.missing, "removedFeeds": labels.removed, "historyTitles": historyTitles,
	}, nil
}
