package server

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/MoeForge/moego/json"
	"newsnext/server/internal/script"
)

func ValidateSources(ctx context.Context, root, resources string) (int, int, error) {
	engine := script.New(resources)
	defer engine.Close()
	entries, err := os.ReadDir(root)
	if err != nil {
		return 0, 0, err
	}
	seen := map[string]bool{}
	feedCount := 0
	rules := []any{}
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), ".") {
			continue
		}
		name, path := entry.Name(), filepath.Join(root, entry.Name())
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
		body, err := readBounded(path, 16<<20)
		if err != nil {
			return 0, 0, fmt.Errorf("Invalid Source '%s': %w", path, err)
		}
		definition := json.RawMessage(body)
		if _, err := sourceModules(definition, filepath.Dir(path)); err != nil {
			return 0, 0, fmt.Errorf("Invalid Source '%s': %w", path, err)
		}
		input := Object{"sourceId": name, "source": definition}
		execution, cancel := context.WithTimeout(ctx, 15*time.Second)
		result, err := engine.Run(execution, "catalog", input, filepath.Dir(path), script.Host{}, nil)
		cancel()
		if err != nil {
			return 0, 0, fmt.Errorf("Invalid Source '%s': %w", path, err)
		}
		var feeds []catalogFeed
		if err := json.Unmarshal(result.Value, &feeds); err != nil {
			return 0, 0, err
		}
		for _, feed := range feeds {
			rules = append(rules, array(feed.Descriptor["requestRules"])...)
		}
		feedCount += len(feeds)
		seen[name] = true
	}
	if _, err := engine.Run(ctx, "rules", Object{"rules": rules}, root, script.Host{}, nil); err != nil {
		return 0, 0, fmt.Errorf("Invalid combined request rules: %w", err)
	}
	return len(seen), feedCount, nil
}
