package server

import (
	"os"
	"path/filepath"
	"strings"

	"github.com/MoeForge/moego/json"

	"newsnext/server/internal/feedvalue"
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
	if err := validate("rss", config); err != nil {
		return err
	}
	if err := json.Unmarshal(raw(config["network"]), &s.rssNetwork); err != nil {
		return err
	}
	return validateRequestRoutes("network", s.rssNetwork)
}

func (s *Server) rssBrowserRule(params Object) (*feedNetworkRule, error) {
	if len(s.rssNetwork) == 0 {
		return nil, nil
	}
	address := rssDefaultURL
	if params["url"] != nil {
		address = strings.TrimFunc(text(params["url"]), feedvalue.Whitespace)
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
