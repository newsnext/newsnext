package server

import (
	"context"
	"errors"

	"github.com/MoeForge/moego/json"
	"github.com/MoeForge/moego/ojson"
)

// FeedEntry belongs to one ordered collection. Value is also used independently
// for hashing, search, read status and storage.
type FeedEntry struct {
	Position int             `json:"position"`
	Value    json.RawMessage `json:"value"`
}

func (load Load) collectionKind() (string, error) {
	kind := load.Result.Metadata["type"]
	if kind == nil {
		kind = object(load.Result.Feed["metadata"])["type"]
	}
	if kind != nil {
		if kind == "list" || kind == "ranking" {
			return text(kind), nil
		}
		return "", invalid("Feed presentation must be list or ranking")
	}
	previous := float64(9007199254740991)
	for _, raw := range load.Result.Items {
		// Only the timestamp determines automatic timeline eligibility.
		published := ojson.GetBytesNoCopy(raw, "publishedAt")
		n := published.Num
		if published.Type != ojson.Number || n < 0 || n > previous || n != float64(int64(n)) {
			return "list", nil
		}
		previous = n
	}
	if len(load.Result.Items) > 0 {
		return "timeline", nil
	}
	return "list", nil
}

// Full collections are dense. Their array order encodes the original positions
// in the request cache and offline card snapshots, just as it does at load time.
// Materialize positions before the first operation that can remove rows.
func (load Load) collection() (Object, error) {
	kind, err := load.collectionKind()
	if err != nil {
		return nil, err
	}
	entries := make([]FeedEntry, len(load.Result.Items))
	for i, value := range load.Result.Items {
		entries[i] = FeedEntry{Position: i + 1, Value: value}
	}
	return Object{"kind": kind, "items": entries}, nil
}

func finalizeFeedCollection(ctx context.Context, feed, params, result Object) (Load, error) {
	timestamp := now()
	output, err := normalizeFeedOutput(ctx, result)
	if err != nil {
		return Load{}, err
	}
	collection, err := resolveFeedResult(ctx, feed, params, FeedResult{Metadata: object(output["metadata"])})
	if err != nil {
		return Load{}, err
	}
	items := array(output["items"])
	collection.Items = make([]json.RawMessage, len(items))
	for i, value := range items {
		collection.Items[i] = raw(value)
	}
	load := Load{Params: params, FetchedAt: timestamp, LoadedAt: timestamp, Result: collection}
	encoded, err := marshal(load)
	if err != nil {
		return Load{}, err
	}
	if len(encoded) > 16<<20 {
		return Load{}, errors.New("Feed result exceeds 16 MiB")
	}
	return load, ctx.Err()
}
