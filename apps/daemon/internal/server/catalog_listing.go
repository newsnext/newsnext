package server

import (
	"context"
	"maps"
	"slices"
	"strings"
	"sync"

	"github.com/MoeForge/moego/json"
)

// Source and loader descriptors are immutable for the life of a revision.
func (s *Source) descriptor() Object {
	source := maps.Clone(s.identity)
	ids := slices.Sorted(maps.Keys(s.Feeds))
	feeds := make([]any, len(ids))
	for i, id := range ids {
		feeds[i] = s.Feeds[id].descriptor
	}
	source["id"], source["feeds"] = s.ID, feeds
	return source
}

func feedSummary(feed Object) Object {
	entry := Object{"id": feed["id"], "source": feed["source"], "version": feed["version"], "metadata": feed["metadata"]}
	if name, ok := feed["name"]; ok {
		entry["name"] = name
	}
	return entry
}

func (c *catalog) list(ctx context.Context, name string) (json.RawMessage, error) {
	var build func() (json.RawMessage, error)
	for build == nil {
		if err := c.ResolveAll(ctx); err != nil {
			return nil, err
		}
		build = c.listing(name)
	}
	value, err := build()
	if err != nil {
		return nil, err
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return slices.Clone(value), nil
}

// Capture the immutable sources under the catalog lock, then sort and encode
// outside it. Reloading a Source detaches both pending and ready lists.
func (c *catalog) listing(name string) func() (json.RawMessage, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if cached := c.listings[name]; cached != nil {
		return cached
	}
	sources := make([]*Source, 0, len(c.sources))
	for _, source := range c.sources {
		if source.Feeds == nil {
			return nil // Discovery added another Source after ResolveAll.
		}
		if len(source.Feeds) > 0 {
			sources = append(sources, source)
		}
	}
	build := sync.OnceValues(func() (json.RawMessage, error) {
		// Preserve qualified Feed ID order even when one Source ID prefixes another.
		slices.SortFunc(sources, func(a, b *Source) int { return strings.Compare(a.ID+":", b.ID+":") })
		result := []any{}
		for _, source := range sources {
			ids := slices.Sorted(maps.Keys(source.Feeds))
			if name == "source.list" {
				entry := maps.Clone(source.identity)
				entry["id"], entry["feedIds"] = source.ID, ids
				result = append(result, entry)
				continue
			}
			for _, id := range ids {
				result = append(result, feedSummary(source.Feeds[id].descriptor))
			}
		}
		return marshal(result)
	})
	if c.listings == nil {
		c.listings = make(map[string]func() (json.RawMessage, error))
	}
	c.listings[name] = build
	return build
}
