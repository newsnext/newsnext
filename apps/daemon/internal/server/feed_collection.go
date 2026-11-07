package server

import (
	"context"
	"encoding/json"
	"fmt"
)

func finalizeFeedCollection(ctx context.Context, collected Object) (Load, error) {
	var baseURL *string
	if value, ok := collected["baseUrl"].(string); ok {
		baseURL = &value
	}
	output, err := normalizeFeedOutput(ctx, collected["result"], baseURL)
	if err != nil {
		return Load{}, err
	}
	load := Load{
		Params:    object(collected["params"]),
		FetchedAt: int64(number(collected["fetchedAt"])),
		LoadedAt:  int64(number(collected["loadedAt"])),
		Result:    FeedResult{Items: []json.RawMessage{}, Metadata: object(output["metadata"])},
	}
	for _, item := range array(output["items"]) {
		load.Result.Items = append(load.Result.Items, raw(item))
	}
	encoded, err := marshal(load)
	if err != nil {
		return Load{}, err
	}
	if len(encoded) > 16<<20 {
		return Load{}, fmt.Errorf("JavaScript result exceeds 16 MiB")
	}
	return load, ctx.Err()
}
