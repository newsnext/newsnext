package server

import (
	"container/list"
	"context"
	"sync"

	"github.com/MoeForge/moego/json"
)

type radarPlanKey struct {
	revision   uint64
	url, title string
}

type radarPlanEntry struct {
	key  radarPlanKey
	body json.RawMessage
}

func (e radarPlanEntry) size() int { return len(e.body) + len(e.key.url) + len(e.key.title) }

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

func (s *Server) radarPlan(ctx context.Context, input Object) (json.RawMessage, error) {
	for {
		if err := s.catalog.ResolveAll(ctx); err != nil {
			return nil, err
		}
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		key := radarPlanKey{s.catalog.RadarRevision(), text(input["url"]), text(input["title"])}
		if body := s.radarPlans.get(key); body != nil {
			return body, nil
		}
		body, err := s.radarScript(ctx, Object{"context": input, "inspect": true})
		if err != nil {
			return nil, err
		}
		if s.catalog.RadarRevision() != key.revision {
			continue
		}
		s.radarPlans.put(key, body)
		return body, nil
	}
}
