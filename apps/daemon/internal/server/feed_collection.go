package server

import (
	"cmp"
	"context"
	"errors"
	"math"
	"slices"

	"github.com/MoeForge/moego/json"
	"github.com/MoeForge/moego/ojson"
)

const maxFeedItems = 50

// FeedEntry belongs to one ordered collection. Value is also used independently
// for hashing, search, read status and storage.
type FeedEntry struct {
	Position int             `json:"position"`
	Value    json.RawMessage `json:"value"`
}

func validFeedType(kind any) bool {
	return kind == "list" || kind == "ranking" || kind == "timeline"
}

func (load Load) feedType() any {
	if kind := load.Result.Metadata["type"]; kind != nil {
		return kind
	}
	return object(load.Result.Feed["metadata"])["type"]
}

func (load Load) collectionKind() (string, error) {
	kind := load.feedType()
	if kind == nil {
		return "list", nil
	}
	if !validFeedType(kind) {
		return "", invalid("Feed type must be list, ranking or timeline")
	}
	return text(kind), nil
}

// Full collections are dense. Their array order encodes the original positions
// in the request cache and offline card snapshots, just as it does at load time.
// Raw timeline previews need sorting. Card snapshots are already in display order.
func (load Load) collection(sortTimeline bool) (Object, error) {
	kind, err := load.collectionKind()
	if err != nil {
		return nil, err
	}
	items := load.Result.Items
	var order []int
	if sortTimeline && kind == "timeline" {
		order = timelineOrder(items)
	}
	entries := make([]FeedEntry, len(items))
	for i := range entries {
		index := i
		if order != nil {
			index = order[i]
		}
		entries[i] = FeedEntry{Position: index + 1, Value: items[index]}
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
	load := Load{Params: params, FetchedAt: timestamp, LoadedAt: timestamp, Result: collection}
	kind, err := load.collectionKind()
	if err != nil {
		return Load{}, err
	}
	// The built-in RSS cache shares the full response across subscription
	// types. Select its entries only after resolving the type for the caller.
	sharedRSS := feed["id"] == rssFeedID
	items := array(output["items"])
	if !sharedRSS && kind != "timeline" {
		items = items[:min(len(items), maxFeedItems)]
	}
	load.Result.Items = make([]json.RawMessage, len(items))
	for i, value := range items {
		load.Result.Items[i] = raw(value)
	}
	if !sharedRSS && kind == "timeline" {
		load.Result.Items = selectFeedItems(load.Result.Items, kind)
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

// Keep the selected observations in source order. A timeline may have its
// newest posts anywhere in the upstream response, even past the first page.
func selectFeedItems(items []json.RawMessage, kind string) []json.RawMessage {
	if len(items) <= maxFeedItems {
		return items
	}
	if kind != "timeline" {
		return items[:maxFeedItems]
	}
	// Under the cap keep every occurrence. On overflow, give distinct posts
	// priority so a repeated post cannot displace another visible post.
	selected := make([]int, 0, maxFeedItems)
	var repeats []int
	seen := make(map[string]bool, maxFeedItems)
	for _, index := range timelineOrder(items) {
		key := rawFeedItemKey(items[index])
		if seen[key] {
			if len(repeats) < maxFeedItems {
				repeats = append(repeats, index)
			}
			continue
		}
		seen[key] = true
		selected = append(selected, index)
		if len(selected) == maxFeedItems {
			break
		}
	}
	selected = append(selected, repeats[:maxFeedItems-len(selected)]...)
	slices.Sort(selected)
	result := make([]json.RawMessage, len(selected))
	for i, index := range selected {
		result[i] = items[index]
	}
	return result
}

func timelineOrder(items []json.RawMessage) []int {
	times := make([]float64, len(items))
	order := make([]int, len(items))
	for i, item := range items {
		order[i] = i
		published := ojson.GetBytesNoCopy(item, "publishedAt")
		times[i] = math.Inf(-1)
		if published.Type == ojson.Number {
			times[i] = published.Num
		}
	}
	slices.SortStableFunc(order, func(i, j int) int { return cmp.Compare(times[j], times[i]) })
	return order
}
