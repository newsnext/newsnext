package server

import (
	"context"
	"errors"

	"github.com/MoeForge/moego/json"
)

func finalizeFeedCollection(ctx context.Context, params, result Object) (Load, error) {
	timestamp := now()
	output, err := normalizeFeedOutput(ctx, result)
	if err != nil {
		return Load{}, err
	}
	items := array(output["items"])
	load := Load{
		Params:    params,
		FetchedAt: timestamp,
		LoadedAt:  timestamp,
		Result:    FeedResult{Items: make([]json.RawMessage, len(items)), Metadata: object(output["metadata"])},
	}
	for i, item := range items {
		load.Result.Items[i] = raw(item)
	}
	encoded, err := marshal(load)
	if err != nil {
		return Load{}, err
	}
	if len(encoded) > 16<<20 {
		return Load{}, errors.New("Feed result exceeds 16 MiB")
	}
	return load, ctx.Err()
}
