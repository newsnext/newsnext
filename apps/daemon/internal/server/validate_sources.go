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
	definition := json.RawMessage(body)
	if _, err := sourceModules(definition, filepath.Dir(path)); err != nil {
		return 0, err
	}
	execution, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	input := Object{"sourceId": name, "source": definition}
	result, err := engine.Run(execution, "validate", input, filepath.Dir(path), script.Host{}, nil)
	if err != nil {
		return 0, err
	}
	var validation struct {
		FeedCount int `json:"feedCount"`
		Requests  []struct {
			FeedID     string            `json:"feedId"`
			URL        string            `json:"url"`
			Method     string            `json:"method"`
			Network    []feedNetworkRule `json:"network"`
			HasSecrets bool              `json:"hasSecrets"`
		} `json:"requests"`
	}
	if err := json.Unmarshal(result.Value, &validation); err != nil {
		return 0, err
	}
	for _, request := range validation.Requests {
		address, err := parseNetworkURL(request.URL)
		if err != nil {
			return 0, fmt.Errorf("%s.loader.url: %w", request.FeedID, err)
		}
		rule, err := matchFeedNetwork(request.Network, request.Method, address)
		if err == nil {
			err = validateFeedNetworkAccess(request.FeedID, request.Method, address, rule, request.HasSecrets)
		}
		if err != nil {
			return 0, fmt.Errorf("%s.loader.url: %w", request.FeedID, err)
		}
	}
	return validation.FeedCount, nil
}
