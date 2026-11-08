package server

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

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
			candidates := []string{}
			for _, candidate := range []string{"index.js", "index.mjs", "index.ts"} {
				if info, err := os.Stat(filepath.Join(path, candidate)); err == nil && info.Mode().IsRegular() {
					candidates = append(candidates, filepath.Join(path, candidate))
				}
			}
			if len(candidates) != 1 {
				return 0, 0, fmt.Errorf("Expected one Source entry in '%s'", name)
			}
			path = candidates[0]
		} else {
			extension := filepath.Ext(name)
			if strings.Contains(name, ".test.") || strings.Contains(name, ".spec.") || (extension != ".json" && extension != ".mjs" && extension != ".js" && extension != ".ts") {
				continue
			}
			name = strings.TrimSuffix(name, extension)
		}
		if !identifier.MatchString(name) || seen[name] {
			return 0, 0, fmt.Errorf("Invalid or duplicate Source ID '%s'", name)
		}
		input := Object{"sourceId": name}
		if filepath.Ext(path) == ".json" {
			body, err := readBounded(path, 16<<20)
			if err != nil {
				return 0, 0, err
			}
			input["source"] = json.RawMessage(body)
		} else {
			input["entry"] = path
		}
		execution, cancel := context.WithTimeout(ctx, 15*time.Second)
		result, err := engine.Run(execution, "catalog", input, filepath.Dir(path), script.Host{}, nil, parseXML)
		cancel()
		if err != nil {
			return 0, 0, fmt.Errorf("Invalid Source '%s': %w", path, err)
		}
		var feeds []Object
		if err := json.Unmarshal(result.Value, &feeds); err != nil {
			return 0, 0, err
		}
		for _, feed := range feeds {
			rules = append(rules, array(feed["requestRules"])...)
		}
		feedCount += len(feeds)
		seen[name] = true
	}
	if _, err := engine.Run(ctx, "rules", Object{"rules": rules}, root, script.Host{}, nil, parseXML); err != nil {
		return 0, 0, fmt.Errorf("Invalid combined request rules: %w", err)
	}
	return len(seen), feedCount, nil
}
