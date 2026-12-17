package server

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/MoeForge/moego/json"
	"newsnext/server/internal/script"
)

// Validate once at startup with the same schema and rule checks as authored Feeds.
// Subscription execution never needs the Source catalog or a script runtime.
func (s *Server) loadRSSConfig() error {
	config, err := readJSON(filepath.Join(s.Config.Root, "rss.json"))
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(s.ctx, 5*time.Second)
	defer cancel()
	result, err := s.engine.Run(ctx, "validateRssConfig", config, s.Config.Root, script.Host{}, nil)
	if err != nil {
		return scriptError(err)
	}
	return json.Unmarshal(result.Value, &s.rssNetwork)
}

func (s *Server) rssBrowserRule(params Object) (*feedNetworkRule, error) {
	if len(s.rssNetwork) == 0 {
		return nil, nil
	}
	address := rssDefaultURL
	if params["url"] != nil {
		address = strings.TrimFunc(text(params["url"]), feedWhitespace)
	}
	target, err := parseNetworkURL(address)
	if err != nil {
		return nil, err
	}
	rule, err := matchFeedNetwork(s.rssNetwork, "GET", target)
	if err != nil || rule == nil || !rule.usesBrowser() {
		return nil, err
	}
	return rule, nil
}
