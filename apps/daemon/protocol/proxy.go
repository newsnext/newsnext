package protocol

import (
	"net/url"
	"strconv"
	"strings"
)

// ProxySettings applies only to requests issued by the daemon itself.
type ProxySettings struct {
	Mode string `json:"mode"`
	URL  string `json:"url,omitempty"`
}

func (p ProxySettings) Valid() bool {
	switch p.Mode {
	case "", "environment", "direct":
		return p.URL == ""
	case "manual":
		u, err := url.Parse(p.URL)
		if err != nil || len(p.URL) > 2048 || (u.Scheme != "http" && u.Scheme != "https" && u.Scheme != "socks5") ||
			u.Hostname() == "" || u.User != nil || (u.Path != "" && u.Path != "/") || strings.ContainsAny(p.URL, "?#") {
			return false
		}
		port, err := strconv.ParseUint(u.Port(), 10, 16)
		return err == nil && port > 0
	}
	return false
}
