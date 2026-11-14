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

func (s *Server) hasFeed(id string) bool {
	feed, pending := s.readFeed(id)
	return feed != nil || pending
}

func (s *Server) feedDefinitions() map[string]Object {
	feeds := s.catalog.Feeds()
	if feeds == nil {
		feeds = map[string]Object{}
	}
	feeds[rssFeedID] = builtinRSSFeed()
	return feeds
}

type feedExecution struct {
	feed     Object
	revision string
	source   *Source
	key      string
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

// Built-in definitions cannot change during a running process.
func (execution *feedExecution) current(c *catalog) bool {
	if execution.source == nil {
		return true
	}
	source := c.Source(execution.source.ID)
	return source != nil && source.Revision == execution.revision
}

func (s *Server) executeFeed(ctx context.Context, execution *feedExecution, params Object, lease *BrowserLease, traces *fetchDiagnostics) (Load, error) {
	if execution.source == nil {
		return s.executeBuiltinRSS(ctx, params, traces)
	}
	return s.executeSourceFeed(ctx, execution.source, execution.key, params, lease, traces)
}
