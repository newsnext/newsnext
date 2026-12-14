package server

import "context"

// The settings catalog shows metadata at definition defaults, using the same
// resolver as collection, without executing a Feed loader or making requests.
func (s *Server) settingsCatalog(ctx context.Context) (any, error) {
	if err := s.catalog.ResolveAll(ctx); err != nil {
		return nil, err
	}
	feeds := sortedFeeds(s.catalog.Feeds())
	for _, feed := range feeds {
		metadata, err := resolveFeedMetadata(ctx, feed, Object{})
		if err != nil {
			return nil, err
		}
		feed["metadata"] = metadata
	}
	return feeds, nil
}
