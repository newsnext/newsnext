package app

import (
	"bytes"
	"errors"
	"fmt"
	"net/url"
	"slices"
	"strings"

	"github.com/MoeForge/moego/json"
)

func parseAppRoute(value string) (*url.URL, error) {
	u, err := url.Parse(value)
	if err != nil || !isAppRoute(u) {
		return nil, errors.New("invalid NewsNext route")
	}
	return u, nil
}

func isAppRoute(u *url.URL) bool {
	return u.Scheme == "" && u.Host == "" && strings.HasPrefix(u.Path, "/") && !strings.HasPrefix(u.Path, "//") && !strings.Contains(u.Path, `\`)
}

func deepLinkRoute(value, scheme string) (string, error) {
	u, err := url.Parse(value)
	if err != nil {
		return "", errors.New("invalid NewsNext deep link syntax")
	}
	if scheme == "" || u.Scheme != scheme {
		return "", fmt.Errorf("invalid NewsNext deep link scheme %q; expected %q", u.Scheme, scheme)
	}
	if u.User != nil || u.Opaque != "" {
		return "", errors.New("invalid NewsNext deep link authority")
	}
	if u.Host != "" {
		if !strings.EqualFold(u.Host, "rss") || (u.Path != "" && u.Path != "/") || u.Fragment != "" {
			return "", errors.New("invalid NewsNext deep link entry")
		}
		u.Host, u.Path, u.RawPath = "", "/rss", ""
	}
	if u.Path == "/rss" {
		if _, err := rssAddress(u); err != nil {
			return "", err
		}
	}
	u.Scheme = ""
	if !isAppRoute(u) {
		return "", errors.New("invalid NewsNext route")
	}
	return u.String(), nil
}

func rssAddress(route *url.URL) (string, error) {
	params, err := url.ParseQuery(route.RawQuery)
	address := params.Get("add_feed")
	if err != nil || len(params) != 1 || len(params["add_feed"]) != 1 || len(address) > 8192 || !browserURL(address) || route.Fragment != "" {
		return "", errors.New("invalid NewsNext RSS subscription")
	}
	feed, _, _ := strings.Cut(address, "#")
	return feed, nil
}

func desktopOpenRoute(params json.RawMessage) (string, error) {
	if len(params) == 0 {
		return "", nil
	}
	var input struct {
		Route *string `json:"route"`
	}
	decoder := json.NewDecoder(bytes.NewReader(params))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&input); err != nil {
		return "", err
	}
	if input.Route == nil {
		return "", nil
	}
	if _, err := parseAppRoute(*input.Route); err != nil {
		return "", err
	}
	return *input.Route, nil
}

func (a *desktopApp) queueDeepLinkRoute(href string) {
	if tab, ok := settingsRoute(href); ok {
		a.selectSettingsTab(tab)
		a.settingsRequested = true
		a.requested = false
		a.pendingRoute = ""
		return
	}
	a.settingsRequested = false
	a.requested = true
	a.pendingRoute = href
}

func (a *desktopApp) prepareDeepLinks(arguments []string) {
	var route string
	for _, argument := range arguments {
		if href, err := deepLinkRoute(argument, a.deepLinkScheme); err == nil {
			a.startupDeepLinks = append(a.startupDeepLinks, argument)
			route = href
		}
	}
	if route != "" {
		a.queueDeepLinkRoute(route)
	}
}

func (a *desktopApp) openDeepLink(value string) error {
	// MyGo replays launch URLs after readiness; they were seeded before ownership forwarding.
	if index := slices.Index(a.startupDeepLinks, value); index >= 0 {
		a.startupDeepLinks = slices.Delete(a.startupDeepLinks, index, index+1)
		return nil
	}
	route, err := deepLinkRoute(value, a.deepLinkScheme)
	if err != nil || a.quitting {
		return err
	}
	a.queueDeepLinkRoute(route)
	if a.instance != nil && !a.instance.owns() {
		return nil
	}
	a.openRequestedRoute()
	return nil
}
