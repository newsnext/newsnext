package server

import (
	"context"
	"encoding/json"
	"strings"
)

// Snapshot expiration controls freshness, not offline availability. Keep the
// last complete snapshot for every current card and Widget scope.
func (s *Server) maintainCache(ctx context.Context) error {
	if s.Config.Readonly || s.database.cache == nil {
		return nil
	}
	startedAt := now()
	s.workspace.mu.RLock()
	defer s.workspace.mu.RUnlock()
	data := s.workspace.state.Data
	definitions, locations := map[string]Object{}, map[string]string{}
	uncertain := map[string]bool{}
	if s.widgets != nil {
		s.widgets.mu.RLock()
		definitions = clone(s.widgets.definitions)
		s.widgets.mu.RUnlock()
		locations = s.widgets.allLocations()
		for id, directory := range locations {
			manifest, err := s.widgets.manifest(directory)
			if err != nil || canonical(manifest) != canonical(definitions[id]) {
				// Execution reads the filesystem directly and may publish a newer
				// generation before the debounced catalog refresh observes it.
				uncertain[id] = true
			}
		}
	}
	keep := map[string]bool{}
	add := func(id string, cards []string, overrides Object) {
		manifest := definitions[id]
		if manifest == nil || manifest["data"] == nil {
			return
		}
		params, err := resolveWidgetParams(object(manifest["params"]), overrides)
		if err != nil {
			return
		}
		key, _, err := widgetCacheKey(data, id, manifest, cards, params)
		if err == nil {
			keep[key] = true
		}
	}
	for id, manifest := range definitions {
		add(id, stringArray(object(object(manifest["on"])["data_changed"])["cards"]), Object{})
	}
	for _, board := range data.Boards {
		for _, id := range board.Next.LiveWidgets {
			instance := data.LiveWidgets[id]
			cards := board.Now.LiveCards
			if instance.DataScope["type"] == "cards" {
				cards = stringArray(instance.DataScope["cardIds"])
			}
			add(instance.WidgetID, cards, object(instance.Patch["params"]))
		}
	}
	tx, err := s.database.cache.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, "DELETE FROM cache_entries WHERE namespace NOT IN ('app-card','widget-snapshot:') AND ((expires_at IS NOT NULL AND expires_at<=?) OR (namespace='app-feed' AND created_at<=?))", now(), now()-70000); err != nil {
		return err
	}
	// Execution records preserve SDK-requested scopes too. Recompute their keys
	// against current card definitions instead of retaining obsolete hashes.
	rows, err := tx.QueryContext(ctx, "SELECT key,value_json FROM cache_entries WHERE namespace='widget-snapshot:' AND key LIKE '%:scope'")
	if err != nil {
		return err
	}
	scoped := map[string]bool{}
	for rows.Next() {
		var key, value string
		if err := rows.Scan(&key, &value); err != nil {
			rows.Close()
			return err
		}
		id, _, _ := strings.Cut(key, ":")
		scoped[strings.TrimSuffix(key, ":scope")] = true
		var scope widgetCacheScope
		if json.Unmarshal([]byte(value), &scope) == nil {
			add(id, scope.CardIDs, scope.Params)
		}
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return err
	}
	rows, err = tx.QueryContext(ctx, "SELECT namespace,key,created_at FROM cache_entries WHERE namespace IN ('app-card','widget-snapshot:')")
	if err != nil {
		return err
	}
	type cacheKey struct{ namespace, key string }
	orphans := []cacheKey{}
	for rows.Next() {
		var entry cacheKey
		var createdAt int64
		if err := rows.Scan(&entry.namespace, &entry.key, &createdAt); err != nil {
			rows.Close()
			return err
		}
		// Filesystem edits cannot share the SQL transaction lock. A result
		// published during this pass belongs to the next maintenance snapshot.
		if createdAt >= startedAt {
			continue
		}
		if entry.namespace == "app-card" {
			if _, ok := data.LiveCards[entry.key]; ok {
				continue
			}
		} else {
			key := strings.TrimSuffix(strings.TrimSuffix(entry.key, ":inputs"), ":scope")
			id, _, _ := strings.Cut(key, ":")
			legacyScope := !scoped[key] && locations[id] != "" && definitions[id] != nil && definitions[id]["data"] != nil
			if keep[key] || uncertain[id] || legacyScope {
				continue
			}
		}
		orphans = append(orphans, entry)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return err
	}
	for _, entry := range orphans {
		if _, err := tx.ExecContext(ctx, "DELETE FROM cache_entries WHERE namespace=? AND key=?", entry.namespace, entry.key); err != nil {
			return err
		}
	}
	return tx.Commit()
}
