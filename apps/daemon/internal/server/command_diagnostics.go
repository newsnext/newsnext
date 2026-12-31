package server

import (
	"context"
	"maps"
	"path/filepath"
	"slices"
)

// Inspect installed manifests only on demand. Resolve each declared name once
// using the daemon's environment without exposing arguments or running tools.
func (s *Server) commandDiagnostics(ctx context.Context) ([]Object, error) {
	usage := map[string]map[string]bool{}
	add := func(owner string, rules []any) {
		for _, entry := range rules {
			name := text(object(entry)["command"])
			if usage[name] == nil {
				usage[name] = map[string]bool{}
			}
			usage[name][owner] = true
		}
	}
	if err := s.catalog.ResolveAll(ctx); err != nil {
		return nil, err
	}
	for id, feed := range s.catalog.Feeds() {
		add("feed:"+id, array(feed["exec"]))
	}
	for _, id := range directories(s.Config.Widgets) {
		directory := filepath.Join(s.Config.Widgets, id)
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if manifest, err := s.widgets.manifest(directory); err == nil {
			add("widget:"+id, array(manifest["exec"]))
			if source, err := s.widgets.privateSource(ctx, directory, false); err == nil && source != nil {
				for feedID, plan := range source.Feeds {
					add("feed:"+feedID, array(plan.descriptor["exec"]))
				}
			}
		}
	}
	items := make([]Object, 0, len(usage))
	if len(usage) == 0 {
		return items, nil
	}
	searchPath, err := s.commandPaths.get(ctx)
	if err != nil {
		return nil, err
	}
	for _, name := range slices.Sorted(maps.Keys(usage)) {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		path, err := loaderCommandPath(name, searchPath)
		item := Object{"command": name, "available": err == nil, "usedBy": slices.Sorted(maps.Keys(usage[name]))}
		if err == nil {
			item["path"] = path
		} else {
			item["code"] = "EXEC_NOT_FOUND"
		}
		items = append(items, item)
	}
	return items, nil
}
