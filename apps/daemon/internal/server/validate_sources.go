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

func ValidateSources(ctx context.Context, target string) (int, int, error) {
	info, err := os.Stat(target)
	if err != nil {
		return 0, 0, err
	}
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
		count, err := validateSourceFile(ctx, name, target)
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
		if strings.HasPrefix(entry.Name(), ".") || entry.IsDir() && script.InNodeModules(entry.Name()) {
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
		count, err := validateSourceFile(ctx, name, path)
		if err != nil {
			return 0, 0, err
		}
		feedCount += count
		seen[name] = true
	}
	return len(seen), feedCount, nil
}

func validateSourceFile(ctx context.Context, name, path string) (_ int, err error) {
	defer func() {
		if err != nil {
			err = fmt.Errorf("Invalid Source '%s': %w", path, err)
		}
	}()
	body, err := readSourceManifest(path)
	if err != nil {
		return 0, err
	}
	execution, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	source := &Source{ID: name, Directory: filepath.Dir(path)}
	if err := source.compileManifest(execution, body, true); err != nil {
		return 0, err
	}
	if err := source.validateRadar(execution); err != nil {
		return 0, err
	}
	return len(source.Feeds), nil
}

func (source *Source) validateRadar(ctx context.Context) error {
	for _, plan := range source.Feeds {
		if len(array(plan.descriptor["radar"])) == 0 {
			continue
		}
		if _, err := compileRadarRules(ctx, plan.descriptor); err != nil {
			return err
		}
	}
	return ctx.Err()
}
