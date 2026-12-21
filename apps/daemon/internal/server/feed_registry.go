package server

import (
	"context"
	"strings"
)

// Built-in Feeds have static descriptors and do not participate in Source discovery.
func (s *Server) resolveFeed(ctx context.Context, id string) (Object, error) {
	execution, err := s.resolveFeedExecution(ctx, id)
	if err != nil || execution == nil {
		return nil, err
	}
	return clone(execution.feed), nil
}

func (s *Server) readFeed(id string) (Object, bool) {
	if id == rssFeedID {
		return builtinRSSFeed(), false
	}
	return s.catalog.ReadFeed(id)
}

func (s *Server) collectionFeed(card Card) (available, requiresBrowser bool) {
	id := card.FeedID
	if id == rssFeedID {
		rule, _ := s.rssBrowserRule(object(card.Patch["params"]))
		return true, rule != nil
	}
	sourceID, _, _ := strings.Cut(id, ":")
	source := s.catalog.Source(sourceID)
	if source == nil {
		return false, false
	}
	if source.Feeds == nil {
		return true, false // Resolve the descriptor before deciding whether to load.
	}
	plan := source.Feeds[id]
	return plan != nil, plan != nil && plan.requiresBrowser
}

// Take one catalog view for a batch of new cards. Other workspace mutations
// do not depend on the catalog or acquire its lock.
func (s *Server) feedDefinitions(ids []string) map[string]Object {
	if len(ids) == 0 {
		return nil
	}
	s.catalog.mu.RLock()
	defer s.catalog.mu.RUnlock()
	feeds := make(map[string]Object, len(ids))
	for _, id := range ids {
		if _, seen := feeds[id]; seen {
			continue
		}
		if id == rssFeedID {
			feeds[id] = builtinRSSFeed()
		} else if feed := s.catalog.feeds[id]; feed != nil {
			feeds[id] = clone(feed)
		}
	}
	return feeds
}

type feedExecution struct {
	privateDependencies map[string]string
	feed                Object
	revision            string
	source              *Source
	plan                *sourceLoader
	key                 string
	rssRule             *feedNetworkRule
}

func (source *Source) execution(key string) *feedExecution {
	plan := source.Feeds[source.ID+":"+key]
	if plan == nil {
		return nil
	}
	return &feedExecution{feed: plan.descriptor, plan: plan, revision: source.Revision, source: source, key: key}
}

func (execution *feedExecution) requiresBrowser() bool {
	return execution.rssRule != nil || execution.plan != nil && execution.plan.requiresBrowser
}

func (execution *feedExecution) mayUseBrowser() bool {
	return execution.rssRule != nil || execution.plan != nil && execution.plan.mayUseBrowser
}

func (s *Server) resolveFeedExecution(ctx context.Context, id string) (*feedExecution, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if id == rssFeedID {
		feed := builtinRSSFeed()
		return &feedExecution{feed: feed, revision: fingerprint("builtin-feed", feed)}, nil
	}
	sourceID, key, ok := strings.Cut(id, ":")
	if !ok {
		return nil, invalid("Invalid Feed ID")
	}
	source, err := s.catalog.Resolve(ctx, sourceID)
	if err != nil || source == nil {
		return nil, err
	}
	return source.execution(key), nil
}

// Each RSS subscription selects its transport by URL.
func (s *Server) resolveLoadExecution(ctx context.Context, id string, params Object) (*feedExecution, error) {
	execution, err := s.resolveFeedExecution(ctx, id)
	if err != nil || id != rssFeedID {
		return execution, err
	}
	rule, err := s.rssBrowserRule(params)
	if err != nil {
		return nil, err
	}
	if rule != nil {
		execution.rssRule = rule
		execution.revision = fingerprint("rss-network", []any{execution.revision, rule})
	}
	return execution, nil
}

// Built-in definitions cannot change during a running process.
func (execution *feedExecution) current(c *catalog) bool {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return execution.currentLocked(c)
}

func (execution *feedExecution) currentLocked(c *catalog) bool {
	if execution.source == nil {
		return true
	}
	source := c.sources[execution.source.ID]
	return source != nil && source.Revision == execution.revision
}
