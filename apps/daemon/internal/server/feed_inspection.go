package server

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"time"

	"newsnext/server/internal/script"
)

// Only debug and inspect accept a local path. Split at the final colon so
// drive letters and colons in directory names remain part of the path.
func splitFeedTarget(id string) (path, feedID string) {
	if !filepath.IsAbs(id) {
		return "", id
	}
	if i := strings.LastIndexByte(id, ':'); i >= len(filepath.VolumeName(id)) {
		return id[:i], id[i+1:]
	}
	return id, ""
}

// A preview belongs to the manifest on disk, never to an installed Source
// with the same name. Resolve modules relative to its own directory.
func readPreviewSource(path, key string) (*Source, error) {
	if key == "" {
		return nil, invalid("Append :<feed-key> to the absolute Source path")
	}
	path = filepath.Clean(path)
	info, err := os.Stat(path)
	if err != nil {
		return nil, err
	}
	if info.IsDir() {
		path = filepath.Join(path, "source.json")
	} else if filepath.Ext(path) != ".json" {
		return nil, invalid("Expected a Source directory or JSON manifest before the Feed key")
	}
	dir, err := filepath.EvalSymlinks(filepath.Dir(path))
	if err != nil {
		return nil, err
	}
	if script.InNodeModules(path) || script.InNodeModules(dir) {
		return nil, invalid("Sources in node_modules are unavailable")
	}
	name := filepath.Base(path)
	id := strings.TrimSuffix(name, ".json")
	if name == "source.json" {
		id = filepath.Base(filepath.Dir(path))
	}
	// A temporary directory can have a generated name or a reserved catalog ID.
	if !validPackageID(id) || id == "rss" {
		id = "preview"
	}
	path = filepath.Join(dir, name)
	definition, err := readSourceManifest(path)
	if err != nil {
		return nil, err
	}
	return &Source{
		ID: id, Directory: dir, Definition: definition,
		SecretID: "preview:" + fingerprint("source-path", path),
	}, nil
}

func (s *Server) inspectFeed(ctx context.Context, input Object) (any, error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	path, key := splitFeedTarget(text(input["feedId"]))
	if path != "" {
		source, err := readPreviewSource(path, key)
		if err != nil {
			return nil, err
		}
		return inspectFeedDefinition(source.ID, key, source.Definition)
	}
	execution, err := s.resolveFeedExecution(ctx, key)
	if err != nil {
		return nil, err
	}
	if execution == nil || execution.source == nil {
		return nil, fail("FEED_NOT_FOUND", "Authored Feed is unavailable")
	}
	return inspectFeedDefinition(execution.source.ID, execution.key, execution.source.Definition)
}

func inspectFeedDefinition(sourceID, key string, definition []byte) (any, error) {
	manifest, err := parseSourceManifest(sourceID, definition)
	if err != nil {
		return nil, err
	}
	for _, entry := range array(manifest["feeds"]) {
		feed := object(entry)
		if feed["id"] != key {
			continue
		}
		trace := feedTrace{origins: Object{}, omitted: []string{}}
		config := expandFeedConfig(feed, object(manifest["snippets"]), &trace)
		return Object{"feedId": sourceID + ":" + key, "config": config, "origins": trace.origins, "omitted": trace.omitted}, nil
	}
	return nil, fail("FEED_NOT_FOUND", "Feed is unavailable")
}
