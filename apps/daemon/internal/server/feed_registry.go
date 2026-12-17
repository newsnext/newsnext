package server

import (
	"context"
	"slices"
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
	feed := source.Feeds[id]
	return feed != nil, feedRequiresBrowser(feed, source.requestNetworks[id])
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
	feed     Object
	revision string
	source   *Source
	key      string
	rssRule  *feedNetworkRule
}

func (execution *feedExecution) requiresBrowser() bool {
	return execution.rssRule != nil || execution.source != nil && feedRequiresBrowser(execution.feed, execution.source.requestNetworks[text(execution.feed["id"])])
}

func (execution *feedExecution) mayUseBrowser() bool {
	return execution.rssRule != nil || execution.source != nil && slices.ContainsFunc(execution.source.requestNetworks[text(execution.feed["id"])], func(rule feedNetworkRule) bool {
		return rule.usesBrowser()
	})
}

func feedRequiresBrowser(feed Object, rules []feedNetworkRule) bool {
	return len(array(feed["secrets"])) > 0 || len(rules) > 0 && !slices.ContainsFunc(rules, func(rule feedNetworkRule) bool {
		return !rule.usesBrowser()
	})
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
	if err != nil || source == nil || source.Feeds[id] == nil {
		return nil, err
	}
	return &feedExecution{feed: source.Feeds[id], revision: source.Revision, source: source, key: key}, nil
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

func (s *Server) executeFeed(ctx context.Context, execution *feedExecution, params Object, lease *BrowserLease, traces *fetchDiagnostics) (Load, error) {
	if execution.source == nil {
		return s.executeBuiltinRSS(ctx, params, execution.rssRule, lease, traces)
	}
	return s.executeSourceFeed(ctx, execution.source, execution.key, params, lease, traces)
}
