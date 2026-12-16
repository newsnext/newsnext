package server

import "context"

// The LiveCard creation catalog shows metadata at definition defaults, using the same
// resolver as collection, without executing a Feed loader or making requests.
func (s *Server) liveCardCatalog(ctx context.Context) ([]Object, error) {
	if err := s.catalog.ResolveAll(ctx); err != nil {
		return nil, err
	}
	feeds := s.catalog.Feeds()
	for _, feed := range feeds {
		metadata, err := resolveFeedMetadata(ctx, feed, Object{})
		if err != nil {
			return nil, err
		}
		feed["metadata"] = metadata
	}
	feeds[rssFeedID] = builtinRSSFeed()
	return sortedFeeds(feeds), nil
}
