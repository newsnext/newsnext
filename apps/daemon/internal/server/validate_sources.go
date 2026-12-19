package server

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"newsnext/server/internal/script"
)

func ValidateSources(ctx context.Context, target, resources string) (int, int, error) {
	info, err := os.Stat(target)
	if err != nil {
		return 0, 0, err
	}
	engine := script.New(resources)
	defer engine.Close()
	if !info.IsDir() {
		name := filepath.Base(target)
		if filepath.Ext(name) != ".json" {
			return 0, 0, fmt.Errorf("Expected a Source JSON manifest or directory: %s", target)
		}
		name = strings.TrimSuffix(name, ".json")
		if name == "source" {
			name = filepath.Base(filepath.Dir(target))
		}
		if !identifier.MatchString(name) {
			return 0, 0, fmt.Errorf("Invalid Source ID '%s'", name)
		}
		count, err := validateSourceFile(ctx, engine, name, target)
		if err != nil {
			return 0, 0, err
		}
		return 1, count, nil
	}
	entries, err := os.ReadDir(target)
	if err != nil {
		return 0, 0, err
	}
	seen := map[string]bool{}
	feedCount := 0
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), ".") {
			continue
		}
		name, path := entry.Name(), filepath.Join(target, entry.Name())
		if entry.IsDir() {
			path = filepath.Join(path, "source.json")
		} else {
			if filepath.Ext(name) != ".json" || strings.Contains(name, ".test.") || strings.Contains(name, ".spec.") {
				continue
			}
			name = strings.TrimSuffix(name, ".json")
		}
		if !identifier.MatchString(name) || seen[name] {
			return 0, 0, fmt.Errorf("Invalid or duplicate Source ID '%s'", name)
		}
		count, err := validateSourceFile(ctx, engine, name, path)
		if err != nil {
			return 0, 0, err
		}
		feedCount += count
		seen[name] = true
	}
	return len(seen), feedCount, nil
}

func validateSourceFile(ctx context.Context, engine *script.Engine, name, path string) (_ int, err error) {
	defer func() {
		if err != nil {
			err = fmt.Errorf("Invalid Source '%s': %w", path, err)
		}
	}()
	body, err := readBounded(path, 16<<20)
	if err != nil {
		return 0, err
	}
	execution, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	source := &Source{ID: name, Directory: filepath.Dir(path)}
	if err := source.compileManifest(execution, body, true); err != nil {
		return 0, err
	}
	radar := []Object{}
	for id, plan := range source.Feeds {
		config := plan.descriptor
		if len(array(config["radar"])) > 0 {
			radar = append(radar, Object{"id": id, "params": config["params"], "radar": config["radar"]})
		}
	}
	// Path syntax belongs to the Radar matcher, outside Feed loading.
	if len(radar) > 0 {
		if _, err := engine.Run(execution, "validateRadar", radar, filepath.Dir(path), script.Host{}, nil); err != nil {
			return 0, err
		}
	}
	return len(source.Feeds), nil
}
