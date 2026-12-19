package server

import (
	"container/list"
	"context"
	"sync"

	"github.com/MoeForge/moego/json"
)

type radarPlanKey struct {
	revision uint64
	url      string
}

type radarPlanEntry struct {
	key  radarPlanKey
	body json.RawMessage
}

func (e radarPlanEntry) size() int { return len(e.body) + len(e.key.url) }

type radarPlanCache struct {
	mu       sync.Mutex
	revision uint64
	entries  map[radarPlanKey]*list.Element
	order    list.List
	size     int
}

func (c *radarPlanCache) get(key radarPlanKey) json.RawMessage {
	c.mu.Lock()
	defer c.mu.Unlock()
	if element := c.entries[key]; element != nil {
		c.order.MoveToFront(element)
		return element.Value.(radarPlanEntry).body
	}
	return nil
}

func (c *radarPlanCache) put(key radarPlanKey, body json.RawMessage) {
	entry := radarPlanEntry{key, body}
	if entry.size() > 8<<20 {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if key.revision < c.revision {
		return
	}
	if c.entries == nil || key.revision != c.revision {
		c.entries = map[radarPlanKey]*list.Element{}
		c.order.Init()
		c.size = 0
		c.revision = key.revision
	}
	if element := c.entries[key]; element != nil {
		c.order.MoveToFront(element)
		return
	}
	c.entries[key] = c.order.PushFront(entry)
	c.size += entry.size()
	for len(c.entries) > 128 || c.size > 8<<20 {
		last := c.order.Back()
		entry := last.Value.(radarPlanEntry)
		delete(c.entries, entry.key)
		c.size -= entry.size()
		c.order.Remove(last)
	}
}

// The index references immutable descriptors of one catalog revision. The
// watcher and on-demand Source resolution advance the revision. A warm badge
// lookup should not read every Source file or duplicate the entire catalog.
type radarIndex struct {
	revision uint64
	matcher  radarMatcher
	loading  chan struct{}
}

func (c *catalog) radarMatcher(ctx context.Context) (radarMatcher, uint64, error) {
	for {
		if err := ctx.Err(); err != nil {
			return nil, 0, err
		}
		c.mu.Lock()
		index := c.radar
		if index.matcher != nil && index.revision == c.radarRevision {
			c.mu.Unlock()
			return index.matcher, index.revision, nil
		}
		if index.loading != nil {
			c.mu.Unlock()
			select {
			case <-ctx.Done():
				return nil, 0, ctx.Err()
			case <-index.loading:
				continue
			}
		}
		c.radar.loading = make(chan struct{})
		c.mu.Unlock()
		matcher, revision, err := c.buildRadarMatcher(ctx)
		c.mu.Lock()
		close(c.radar.loading)
		c.radar = radarIndex{}
		if err == nil && revision == c.radarRevision {
			c.radar = radarIndex{matcher: matcher, revision: revision}
		}
		c.mu.Unlock()
		if err != nil {
			return nil, 0, err
		}
	}
}

func (c *catalog) buildRadarMatcher(ctx context.Context) (radarMatcher, uint64, error) {
	if err := c.ResolveAll(ctx); err != nil {
		return nil, 0, err
	}
	c.mu.RLock()
	// A concurrent refresh may have introduced a new, unresolved Source.
	for _, source := range c.sources {
		if source.Feeds == nil {
			c.mu.RUnlock()
			return nil, 0, nil
		}
	}
	revision := c.radarRevision
	feeds := sortedFeeds(c.feeds)
	c.mu.RUnlock()
	matcher := radarMatcher{}
	for _, feed := range feeds {
		if err := ctx.Err(); err != nil {
			return nil, 0, err
		}
		rules, err := compileRadarRules(ctx, feed)
		if err != nil && c.logs != nil && ctx.Err() == nil {
			c.logs.write("warn", "newsnext::radar", err.Error())
		}
		matcher.add(rules)
	}
	return matcher, revision, ctx.Err()
}

// Badge and discovery share URL-only plans. Never cache the title, selected
// browser, page contents or resolved suggestions.
func (s *Server) radarPlan(ctx context.Context, url string) (radarMatcher, Object, error) {
	matcher, revision, err := s.catalog.radarMatcher(ctx)
	if err != nil {
		return nil, nil, err
	}
	key := radarPlanKey{revision, url}
	if data := s.radarPlans.get(key); data != nil {
		var plan Object
		if err := json.Unmarshal(data, &plan); err != nil {
			return nil, nil, err
		}
		return matcher, plan, nil
	}
	plan, err := matcher.plan(ctx, Object{"url": url})
	if err != nil {
		return nil, nil, err
	}
	body, err := marshal(plan)
	if err != nil {
		return nil, nil, err
	}
	if len(body) > 16<<20 {
		return nil, nil, invalid("Radar plan exceeds 16 MiB")
	}
	s.radarPlans.put(key, body)
	return matcher, plan, nil
}
