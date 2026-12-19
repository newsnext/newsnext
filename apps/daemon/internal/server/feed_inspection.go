package server

import (
	"context"
	"time"
)

func (s *Server) developerInspect(ctx context.Context, input Object) (any, error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	sourceID, key := text(input["sourceId"]), text(input["feedId"])
	definition := raw(input["source"])
	if sourceID == "" {
		execution, err := s.resolveFeedExecution(ctx, key)
		if err != nil {
			return nil, err
		}
		if execution == nil || execution.source == nil {
			return nil, fail("FEED_NOT_FOUND", "Authored Feed is unavailable")
		}
		sourceID, key, definition = execution.source.ID, execution.key, execution.source.Definition
	}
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
