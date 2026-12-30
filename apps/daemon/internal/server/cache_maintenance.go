package server

import (
	"context"
	"database/sql"
	"path/filepath"
	"strings"

	"github.com/MoeForge/moego/json"
)

// Snapshot expiration controls freshness, not offline availability. Keep the
// last complete snapshot for every current card and Widget scope.
func (s *Server) maintainCache(ctx context.Context) error {
	if s.Config.Readonly || s.database.cache == nil {
		return nil
	}
	startedAt := now()
	// Skip projection payloads and finish this independent read before
	// acquiring the workspace lock. Deletes recheck the sampled incarnation.
	projections, err := s.database.cardProjectionVersions(ctx)
	if err != nil {
		return err
	}
	if err := s.maintainCacheEntries(ctx, startedAt); err != nil || len(projections) == 0 {
		return err
	}
	// Take the workspace read lock after the history writer and keep it through
	// commit. The card may have been restored while waiting for the writer.
	s.database.writeMu.Lock()
	defer s.database.writeMu.Unlock()
	s.workspace.mu.RLock()
	defer s.workspace.mu.RUnlock()
	return s.database.transactionLocked(ctx, func(tx *sql.Tx) error {
		for id, version := range projections {
			if card, ok := s.workspace.state.Data.LiveCards[id]; ok && version.matches(card) {
				continue
			}
			if _, err := tx.ExecContext(ctx, "DELETE FROM card_snapshots WHERE card_id=? AND scope_id=? AND card_created_at=? AND change_revision=?", id, version.scope, version.createdAt, version.revision); err != nil {
				return err
			}
		}
		return nil
	}, (*sql.Tx).Commit)
}

func (s *Server) maintainCacheEntries(ctx context.Context, startedAt int64) error {
	s.workspace.mu.RLock()
	defer s.workspace.mu.RUnlock()
	data := s.workspace.state.Data
	var definitions map[string]widgetDefinition
	uncertain := map[string]bool{}
	if s.widgets != nil {
		s.widgets.mu.RLock()
		definitions = s.widgets.definitions
		s.widgets.mu.RUnlock()
		for _, id := range directories(s.Config.Widgets) {
			directory := filepath.Join(s.Config.Widgets, id)
			def, err := s.widgets.readDefinition(directory)
			if err != nil || !def.equal(definitions[id]) {
				// Execution reads the filesystem directly and may publish a newer
				// generation before the debounced catalog refresh observes it.
				uncertain[id] = true
			}
		}
	}
	keep := map[string]bool{}
	add := func(id, connectionID string, cards []string, overrides Object, available map[string]Card) {
		manifest := definitions[id].manifest
		if manifest == nil || manifest["loader"] == nil {
			return
		}
		cards, params, err := resolveWidgetInputs(ctx, manifest, overrides, cards, available)
		if err != nil {
			return
		}
		key, _, err := widgetCacheKey(data, id, connectionID, manifest, cards, params)
		if err == nil {
			keep[key] = true
		}
	}
	for id, def := range definitions {
		add(id, "", stringArray(object(object(def.manifest["on"])["data_changed"])["cards"]), Object{}, nil)
	}
	bindings := map[[2]string]bool{}
	for _, board := range data.Boards {
		for _, id := range board.Next.LiveWidgets {
			instance := data.LiveWidgets[id]
			bindings[[2]string{instance.WidgetID, instance.BrowserConnectionID}] = true
			cards := widgetCards(definitions[instance.WidgetID].manifest, board)
			add(instance.WidgetID, instance.BrowserConnectionID, cards, object(instance.Patch["params"]), data.LiveCards)
		}
	}
	tx, err := s.database.cache.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, "DELETE FROM cache_entries WHERE namespace != 'widget-snapshot:' AND ((expires_at IS NOT NULL AND expires_at<=?) OR (namespace='app-feed' AND created_at<=?))", now(), now()-feedCacheTTL); err != nil {
		return err
	}
	// Execution records preserve SDK-requested scopes too. Recompute their keys
	// against current card definitions instead of retaining obsolete hashes.
	rows, err := tx.QueryContext(ctx, "SELECT key,value_json FROM cache_entries WHERE namespace='widget-snapshot:' AND key LIKE '%:scope'")
	if err != nil {
		return err
	}
	for rows.Next() {
		var key, value string
		if err := rows.Scan(&key, &value); err != nil {
			rows.Close()
			return err
		}
		base := strings.TrimSuffix(key, ":scope")
		if keep[base] {
			continue
		}
		id, _, _ := strings.Cut(base, ":")
		manifest := definitions[id].manifest
		var scope widgetCacheScope
		if manifest == nil || json.Unmarshal([]byte(value), &scope) != nil {
			continue
		}
		if scope.BrowserConnectionID != "" && !bindings[[2]string{id, scope.BrowserConnectionID}] {
			continue
		}
		// The snapshot stores resolved inputs, including independent named selections.
		if current, _, err := widgetCacheKey(data, id, scope.BrowserConnectionID, manifest, scope.CardIDs, scope.Params); err == nil && current == base {
			keep[current] = true
		}
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return err
	}
	rows, err = tx.QueryContext(ctx, "SELECT key,created_at FROM cache_entries WHERE namespace='widget-snapshot:'")
	if err != nil {
		return err
	}
	var orphans []string
	for rows.Next() {
		var entry string
		var createdAt int64
		if err := rows.Scan(&entry, &createdAt); err != nil {
			rows.Close()
			return err
		}
		// Filesystem edits cannot share the SQL transaction lock. A result
		// published during this pass belongs to the next maintenance snapshot.
		if createdAt >= startedAt {
			continue
		}
		key := entry
		for _, suffix := range []string{":inputs", ":scope", ":failure"} {
			if base, ok := strings.CutSuffix(entry, suffix); ok {
				key = base
				break
			}
		}
		id, _, _ := strings.Cut(key, ":")
		if keep[key] || uncertain[id] {
			continue
		}
		orphans = append(orphans, entry)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return err
	}
	for _, entry := range orphans {
		if _, err := tx.ExecContext(ctx, "DELETE FROM cache_entries WHERE namespace='widget-snapshot:' AND key=?", entry); err != nil {
			return err
		}
	}
	return tx.Commit()
}
