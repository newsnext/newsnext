package server

import (
	"context"
	"database/sql"
	"fmt"
	"maps"
	"time"

	"github.com/MoeForge/moego/json"
)

type liveCardSummary struct {
	CardID           string `json:"cardId"`
	InputKey         string `json:"inputKey"`
	Revision         int64  `json:"revision"`
	DefinitionStatus string `json:"definitionStatus"`
	Feed             Object `json:"feed"`
	Metadata         Object `json:"metadata,omitzero"`
}

type liveCardContent struct {
	feedCollection
	Params      Object `json:"params"`
	FeedVersion int    `json:"feedVersion"`
	FetchedAt   int64  `json:"fetchedAt"`
}

type liveCardReadResult struct {
	liveCardSummary
	Content *liveCardContent `json:"content"`
}

type cardReadView struct {
	tx       *sql.Tx
	revision int64
	retained map[string]cardSnapshot
}

func (s *Server) beginCardRead(ctx context.Context, ids []string) (*cardReadView, error) {
	tx, err := s.database.history.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, err
	}
	// BEGIN is deferred. Order the first SQLite read with revision publication,
	// then read the pinned WAL snapshot without holding up other cards.
	s.cardMu.Lock()
	defer s.cardMu.Unlock()
	var version int
	if err := tx.QueryRowContext(ctx, "SELECT version FROM schema_metadata WHERE id=1").Scan(&version); err != nil {
		tx.Rollback()
		return nil, err
	}
	view := &cardReadView{tx: tx, revision: s.nextCardRevision()}
	if len(s.readonlyCardLoads) > 0 {
		view.retained = make(map[string]cardSnapshot)
		for _, id := range ids {
			if saved, ok := s.readonlyCardLoads[id]; ok {
				view.retained[id] = saved
			}
		}
	}
	return view, nil
}

func (s *Server) cardSummaries(ctx context.Context, ids []string) ([]liveCardSummary, error) {
	view, err := s.beginCardRead(ctx, ids)
	if err != nil {
		return nil, err
	}
	defer view.tx.Rollback()
	cards := s.workspace.readSummaryCards(ids)
	result := make([]liveCardSummary, 0, len(cards))
	appendSummary := func(id string, snapshot *Load) error {
		card, ok := cards[id]
		if !ok {
			return nil
		}
		definition, pending := s.readFeed(card.FeedID)
		retained, err := latestCardSnapshot(ctx, id, card, definition, nil, view.retained)
		if err != nil {
			return err
		}
		if retained != nil && (snapshot == nil || retained.LoadedAt >= snapshot.LoadedAt) {
			snapshot = &retained.Load
		}
		summary, err := summarizeCard(ctx, id, card, definition, snapshot, view.revision)
		if err == nil {
			if pending {
				summary.DefinitionStatus = "pending"
			}
			result = append(result, summary)
		}
		return err
	}
	for offset := 0; offset < len(ids); offset += 100 {
		batch := ids[offset:min(offset+100, len(ids))]
		snapshots, err := cardSnapshots(ctx, view.tx, batch, cards, true)
		if err != nil {
			return nil, err
		}
		for _, id := range batch {
			var load *Load
			if saved, ok := snapshots[id]; ok {
				load = &saved.Load
			}
			if err := appendSummary(id, load); err != nil {
				return nil, err
			}
		}
	}
	return result, ctx.Err()
}

func mergeFeedMetadata(defaults Object, incoming ...Object) Object {
	metadata := Object{}
	for key, value := range defaults {
		metadata[key] = value
	}
	for _, values := range incoming {
		for _, key := range []string{"title", "id", "icon", "url", "description", "type", "info"} {
			if value, present := values[key]; present {
				metadata[key] = value
			}
		}
	}
	return metadata
}

// Refreshes already have normalized inputs. Independent reads resolve the
// current patch, falling back to the saved definition for an offline Feed.
func (saved *Load) matchesCard(ctx context.Context, card Card, definition, params Object) (bool, error) {
	snapshotFeed := saved.Result.Feed
	if text(snapshotFeed["id"]) != card.FeedID || definition != nil && number(definition["version"]) != number(snapshotFeed["version"]) {
		return false, nil
	}
	if params == nil {
		if definition == nil {
			definition = snapshotFeed
		}
		var err error
		params, err = normalizeFeedParams(ctx, definition, object(card.Patch["params"]))
		if err != nil {
			return false, err
		}
	}
	return canonical(params) == canonical(saved.Params), ctx.Err()
}

func resolveCardMetadata(ctx context.Context, card Card, definition Object, snapshot *FeedResult) (Object, error) {
	var defaults, loaded Object
	if snapshot != nil {
		loaded = snapshot.Metadata
		if snapshot.Feed["metadata"] != nil {
			defaults = object(snapshot.Feed["metadata"])
		}
		if definition == nil {
			definition = snapshot.Feed
		}
	}
	if definition == nil {
		return nil, nil
	}
	if defaults == nil {
		var err error
		defaults, err = resolveFeedMetadata(ctx, definition, object(card.Patch["params"]))
		if err != nil {
			return nil, err
		}
	}
	if snapshot != nil && len(card.Metadata) > 0 {
		loaded = maps.Clone(loaded)
		for _, key := range snapshot.DefaultedFields {
			delete(loaded, key)
		}
	}
	return mergeFeedMetadata(defaults, card.Metadata, loaded), nil
}

// Callers hold cardMu while pinning a read or publishing a successful commit.
// Microseconds keep revisions ordered across normal daemon restarts and within JS's safe integers.
func (s *Server) nextCardRevision() int64 {
	revision := time.Now().UnixMicro()
	if revision <= s.cardRevision {
		revision = s.cardRevision + 1
	}
	s.cardRevision = revision
	return revision
}

// Read-only hosts retain newer projections in memory. Select the whole
// snapshot so its browser and timeline state always belong to the same load.
func latestCardSnapshot(ctx context.Context, id string, card Card, definition, params Object, sources ...map[string]cardSnapshot) (*cardSnapshot, error) {
	var latest *cardSnapshot
	for _, source := range sources {
		saved, ok := source[id]
		if !ok {
			continue
		}
		matches, err := saved.matchesCard(ctx, card, definition, params)
		if err != nil {
			return nil, err
		}
		if matches && (latest == nil || saved.LoadedAt > latest.LoadedAt || saved.LoadedAt == latest.LoadedAt && saved.FetchedAt >= latest.FetchedAt) {
			latest = &saved
		}
	}
	return latest, nil
}

func cardInputKey(card Card) string {
	input := Object{"feedId": card.FeedID, "params": object(card.Patch["params"])}
	if card.BrowserConnectionID != "" {
		input["browserConnectionId"] = card.BrowserConnectionID
	}
	if card.Metadata != nil {
		input["metadata"] = card.Metadata
	}
	return canonical([]any{input})
}

func cardPresentation(ctx context.Context, cardID string, card Card, definition Object, pending bool, snapshot *FeedResult, revision int64) (liveCardSummary, error) {
	if err := initializeContracts(); err != nil {
		return liveCardSummary{}, err
	}
	status := "available"
	if pending {
		status = "pending"
	} else if definition == nil {
		status = "missing"
	}
	feed := definition
	if feed == nil && snapshot != nil {
		feed = snapshot.Feed
	}
	state := liveCardSummary{CardID: cardID, InputKey: cardInputKey(card), Revision: revision, DefinitionStatus: status}
	if feed != nil {
		state.Feed = Object{"id": feed["id"], "version": feed["version"], "source": feed["source"]}
	}
	metadata, err := resolveCardMetadata(ctx, card, definition, snapshot)
	if err != nil {
		return liveCardSummary{}, err
	}
	state.Metadata = metadata
	// Source identities and versions are validated on catalog load. An
	// offline Feed comes from storage, and metadata can include saved overrides.
	fields := schemas["liveCard.readSnapshot.output"].Ref.Properties
	if definition == nil && state.Feed != nil && fields["feed"].AnyOf[0].Validate(state.Feed) != nil ||
		len(metadata) > 0 && fields["metadata"].Validate(metadata) != nil {
		return state, validate("liveCard.readSummaries.output", []any{jsonValue(state)})
	}
	return state, nil
}

func cardReadState(ctx context.Context, cardID string, card Card, definition Object, pending bool, snapshot *Load, revision int64) (*liveCardReadResult, error) {
	var result *FeedResult
	if snapshot != nil {
		result = &snapshot.Result
	}
	state, err := cardPresentation(ctx, cardID, card, definition, pending, result, revision)
	if err != nil {
		return nil, err
	}
	view := &liveCardReadResult{liveCardSummary: state}
	if snapshot != nil {
		collection, err := snapshot.collection(false)
		if err != nil {
			return nil, err
		}
		version := number(snapshot.Result.Feed["version"])
		if version < 1 || float64(int(version)) != version || snapshot.Params == nil {
			return nil, invalid("Invalid LiveCard snapshot Feed version or params")
		}
		view.Content = &liveCardContent{feedCollection: *collection, Params: snapshot.Params, FeedVersion: int(version), FetchedAt: snapshot.FetchedAt}
	}
	return view, nil
}

func summarizeCard(ctx context.Context, id string, card Card, definition Object, snapshot *Load, revision int64) (liveCardSummary, error) {
	if err := ctx.Err(); err != nil {
		return liveCardSummary{}, err
	}
	if snapshot != nil {
		matches, _ := snapshot.matchesCard(ctx, card, definition, nil)
		if ctx.Err() != nil {
			return liveCardSummary{}, ctx.Err()
		}
		if !matches {
			snapshot = nil
		}
	}
	var snapshotResult *FeedResult
	if snapshot != nil {
		snapshotResult = &snapshot.Result
	}
	return cardPresentation(ctx, id, card, definition, false, snapshotResult, revision)
}

func (s *Server) ranking(ctx context.Context, input Object) (any, error) {
	cardID := text(input["cardId"])
	card, ok := s.workspace.readCard(cardID)
	if !ok {
		return nil, invalid("LiveCard is unavailable")
	}
	itemMatch := "COALESCE(c.observed_url,i.url)=?"
	itemIdentity := text(input["url"])
	if id := text(input["id"]); id != "" {
		itemMatch = "c.observed_id=?"
		itemIdentity = id
	}
	filters, err := s.cardFilters(ctx, []scopedCard{{ID: cardID, Card: card}}, s.newsRules())
	if err != nil {
		return nil, err
	}
	// Keep the common path on projected IDs/URLs. A rule only needs the
	// matching versions, including duplicate identities with different titles.
	filter := filters[cardID]
	payload, group := "NULL", ""
	if filter != nil {
		payload = "CASE WHEN i.id IS NOT NULL THEN history_json(c.payload) END"
		group = ",CASE WHEN i.id IS NOT NULL THEN c.id END"
	}
	rows, err := s.database.history.QueryContext(ctx, `SELECT o.observed_at,
		min(CASE WHEN i.id IS NOT NULL THEN si.position END),`+payload+`
		FROM history_datasets d JOIN history_observations o ON o.dataset_id=d.dataset_key
		LEFT JOIN history_snapshot_items si ON si.snapshot_id=o.snapshot_id
		LEFT JOIN history_contents c ON c.id=si.content_id
		LEFT JOIN history_items i ON i.id=c.item_id AND i.source_id=d.source_id AND `+itemMatch+`
		WHERE d.worker_id=? AND d.feed_id=? AND d.feed_version=? AND d.params_json=?
		AND o.kind='ranking' AND o.observed_at>=?
		GROUP BY o.id`+group+` ORDER BY o.observed_at`,
		itemIdentity, card.HistoryScopeID, card.FeedID, input["feedVersion"], canonical(input["params"]), now()-86400000)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []any{}
	var sample Object
	var lastAt, best int64
	for rows.Next() {
		var at int64
		var position sql.NullInt64
		var content []byte
		if err := rows.Scan(&at, &position, &content); err != nil {
			return nil, fmt.Errorf("Ranking history: %w", err)
		}
		if sample == nil || at != lastAt {
			lastAt, best = at, 0
			sample = Object{"observedAt": at, "position": nil}
			result = append(result, sample)
		}
		if position.Valid && (best == 0 || position.Int64 < best) && (filter == nil || !filter.blocks(object(json.RawMessage(content)))) {
			best = position.Int64
			sample["position"] = best
		}
	}
	return result, rows.Err()
}
