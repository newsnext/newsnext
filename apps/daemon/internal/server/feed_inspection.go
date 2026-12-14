package server

import (
	"context"
	"time"

	"github.com/MoeForge/moego/json"
	"newsnext/server/internal/script"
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
	output, err := s.engine.Run(ctx, "inspect", Object{"sourceId": sourceID, "source": definition, "feedKey": key}, s.Config.Root, script.Host{}, nil)
	if err != nil {
		return nil, scriptError(err)
	}
	var result Object
	if err := json.Unmarshal(output.Value, &result); err != nil {
		return nil, err
	}
	return result, nil
}
