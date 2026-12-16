package server

import (
	"net/http"
	"net/netip"
	"net/url"
	"newsnext/server/protocol"
	"strings"
)

func (w *Workspace) networkProxy() protocol.ProxySettings {
	w.mu.RLock()
	defer w.mu.RUnlock()
	p := w.state.Proxy
	if p.Mode == "" {
		p.Mode = "environment"
	}
	return p
}

// net/http chooses a connection pool by proxy and destination for each request.
// In-flight requests keep their connection while new requests use the saved mode.
func (w *Workspace) proxyForRequest(r *http.Request) (*url.URL, error) {
	p := w.networkProxy()
	switch p.Mode {
	case "environment":
		return http.ProxyFromEnvironment(r)
	case "direct":
		return nil, nil
	case "manual":
		host := strings.TrimSuffix(r.URL.Hostname(), ".")
		ip, _ := netip.ParseAddr(host)
		if strings.EqualFold(host, "localhost") || ip.IsLoopback() {
			return nil, nil
		}
		return url.Parse(p.URL)
	default:
		return nil, invalid("Unknown proxy mode")
	}
}

func (s *Server) updateProxy(input Object) (any, error) {
	next := protocol.ProxySettings{Mode: text(input["mode"]), URL: strings.TrimSpace(text(input["url"]))}
	if !next.Valid() {
		return nil, invalid("Invalid proxy settings")
	}
	_, err := s.workspace.updateConfig(func(c *persistedConfig, _ ApplicationData) error {
		c.Proxy = next
		return nil
	})
	if err != nil {
		return nil, err
	}
	s.rssClient.CloseIdleConnections()
	return next, nil
}
