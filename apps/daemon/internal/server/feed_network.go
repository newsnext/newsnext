package server

import (
	"cmp"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync/atomic"

	"github.com/MoeForge/moego/regexp"
)

const (
	networkDirect              = "direct"
	networkExtensionBackground = "extension.background"
	networkExtensionTab        = "extension.tab"
)

type feedNetworkRule struct {
	Priority  int `json:"priority"`
	Condition struct {
		Origin         string   `json:"origin"`
		RequestDomains []string `json:"requestDomains"`
		Path           string   `json:"path"`
		PathPrefix     string   `json:"pathPrefix"`
		Methods        []string `json:"methods"`
	} `json:"condition"`
	Action feedNetworkAction `json:"action"`
}

type feedNetworkAction struct {
	Transport         string            `json:"transport"`
	TabURL            string            `json:"tabUrl"`
	Credentials       string            `json:"credentials"`
	SetRequestHeaders map[string]string `json:"setRequestHeaders"`
}

func networkOrigin(address *url.URL) string {
	host := strings.ToLower(address.Host)
	if address.Scheme == "http" && address.Port() == "80" || address.Scheme == "https" && address.Port() == "443" {
		host = host[:strings.LastIndexByte(host, ':')]
	}
	return address.Scheme + "://" + host
}

func validNetworkURL(address *url.URL) bool {
	return address.User == nil && address.Hostname() != "" && (address.Scheme == "http" || address.Scheme == "https")
}

func parseNetworkURL(raw string) (*url.URL, error) {
	address, err := url.Parse(raw)
	if err != nil || !validNetworkURL(address) {
		return nil, invalid("Invalid network URL")
	}
	return address, nil
}

func matchFeedNetwork(rules []feedNetworkRule, method string, address *url.URL) (*feedNetworkRule, error) {
	if !validNetworkURL(address) {
		return nil, invalid("Invalid Feed network URL")
	}
	escaped := strings.ToLower(address.EscapedPath())
	segments := strings.Split(address.Path, "/")
	ambiguousPath := strings.Contains(escaped, "%2f") || strings.Contains(escaped, "%5c") || strings.Contains(escaped, "%25") ||
		strings.Contains(address.Path, "//") || slices.Contains(segments, ".") || slices.Contains(segments, "..")
	path := address.Path
	if path == "" {
		path = "/"
	}
	origin := networkOrigin(address)
	hostname := strings.ToLower(address.Hostname())
	var best *feedNetworkRule
	ambiguous := false
	for i := range rules {
		rule := &rules[i]
		condition := &rule.Condition
		if len(condition.Methods) > 0 && !slices.Contains(condition.Methods, method) {
			continue
		}
		if condition.Origin != "" {
			if condition.Origin != origin {
				continue
			}
		} else if address.Scheme != "https" || address.Port() != "" && address.Port() != "443" ||
			!slices.ContainsFunc(condition.RequestDomains, func(domain string) bool {
				return domain == hostname || strings.HasSuffix(hostname, "."+domain)
			}) {
			continue
		}
		if ambiguousPath && (condition.Path != "" || condition.PathPrefix != "") {
			return nil, invalid("Ambiguous Feed network path")
		}
		if condition.Path != "" && condition.Path != path {
			continue
		}
		if condition.PathPrefix != "" {
			prefix := strings.TrimSuffix(condition.PathPrefix, "/")
			if path != condition.PathPrefix && !strings.HasPrefix(path, prefix+"/") {
				continue
			}
		}
		compared := 1
		if best != nil {
			compared = compareFeedNetworkRules(rule, best)
		}
		if compared > 0 {
			best, ambiguous = rule, false
		} else if compared == 0 {
			ambiguous = true
		}
	}
	if ambiguous {
		return nil, invalid("Conflicting Feed network rules matched the request")
	}
	return best, nil
}

func compareFeedNetworkRules(left, right *feedNetworkRule) int {
	pathRank := func(rule *feedNetworkRule) int {
		if rule.Condition.Path != "" {
			return 2
		}
		if rule.Condition.PathPrefix != "" {
			return 1
		}
		return 0
	}
	return cmp.Or(
		cmp.Compare(max(left.Priority, 1), max(right.Priority, 1)),
		cmp.Compare(pathRank(left), pathRank(right)),
		cmp.Compare(len(left.Condition.PathPrefix), len(right.Condition.PathPrefix)),
		cmp.Compare(len(left.Condition.Origin), len(right.Condition.Origin)),
	)
}

func (action feedNetworkAction) usesBrowser() bool {
	return action.Transport == networkExtensionBackground || action.Transport == networkExtensionTab
}

func (rule *feedNetworkRule) browserPlan(method string, address *url.URL) browserRulePlan {
	rules := []any{}
	if headers := rule.Action.SetRequestHeaders; len(headers) > 0 {
		changes := make([]any, 0, len(headers))
		keys := make([]string, 0, len(headers))
		for name := range headers {
			keys = append(keys, name)
		}
		slices.Sort(keys)
		for _, name := range keys {
			changes = append(changes, Object{"header": name, "operation": "set", "value": headers[name]})
		}
		// Scope the installed DNR rule to the authorized URL and method. The
		// existing browser lease keeps other rule revisions out of this request.
		path := address.EscapedPath()
		if path == "" {
			path = "/"
		}
		condition := Object{
			"regexFilter":              "^" + regexp.QuoteMeta(networkOrigin(address)+path) + `(\?|$)`,
			"isUrlFilterCaseSensitive": true,
			"requestMethods":           []string{strings.ToLower(method)},
		}
		if host := address.Hostname(); !strings.Contains(host, ":") {
			condition["requestDomains"] = []string{host}
		}
		rules = append(rules, Object{
			"condition": condition,
			"action":    Object{"type": "modifyHeaders", "requestHeaders": changes},
		})
	}
	return browserRulePlan{rules: rules, revision: fingerprint("browser-rules", rules)}
}

func (s *Server) feedNetworkFetch(feedID string, rules []feedNetworkRule, lease *BrowserLease, traces *fetchDiagnostics, hasSecrets bool, onTabHTTPError func(string, int)) func(*http.Request) (*http.Response, error) {
	var count atomic.Int32
	return func(request *http.Request) (response *http.Response, resultErr error) {
		defer func() { resultErr = scriptHostError(resultErr) }()
		rule, err := matchFeedNetwork(rules, request.Method, request.URL)
		if err == nil {
			switch {
			case rule == nil:
				err = invalid(fmt.Sprintf("Feed %q has no network rule for %s %s%s", feedID, request.Method, networkOrigin(request.URL), request.URL.EscapedPath()))
			case count.Add(1) > 64:
				err = invalid("Feed execution exceeds 64 network requests")
			case hasSecrets && !rule.Action.usesBrowser():
				err = invalid("Feed loader with declared secrets requires an extension transport")
			}
		}
		if err != nil {
			if request.Body != nil {
				request.Body.Close()
			}
			return nil, err
		}

		response, err = s.sendNetworkRequest(request, rule, lease, s.httpClient.Transport, s.networkQueue, traces)
		if onTabHTTPError != nil && err == nil && response.StatusCode >= http.StatusBadRequest && rule.Action.Transport == networkExtensionTab {
			onTabHTTPError(rule.Action.TabURL, response.StatusCode)
		}
		return response, err
	}
}

// The caller owns matching, cancellation and caching. Both collections and
// images reach the wire through this dispatcher.
func (s *Server) sendNetworkRequest(request *http.Request, rule *feedNetworkRule, lease *BrowserLease, native http.RoundTripper, queue *requestQueue, traces *fetchDiagnostics) (*http.Response, error) {
	request = request.Clone(request.Context())
	request.Host = request.URL.Host
	for name := range request.Header {
		lower := strings.ToLower(name)
		if strings.HasPrefix(lower, "x-newsnext-") || lower == "cookie" || lower == "cookie2" || lower == "host" {
			delete(request.Header, name)
		}
	}
	for name, value := range rule.Action.SetRequestHeaders {
		if rule.Action.Transport == networkExtensionBackground {
			request.Header.Del(name)
		} else {
			request.Header.Set(name, value)
		}
	}
	var response *http.Response
	var err error
	if rule.Action.usesBrowser() {
		if lease == nil || s.browsers == nil {
			if request.Body != nil {
				request.Body.Close()
			}
			return nil, fail("BROWSER_DISCONNECTED", "Browser is unavailable")
		}
		credentials := "omit"
		if rule.Action.Credentials == "include" {
			credentials = "include"
		}
		request.Header.Set("X-NewsNext-Credentials", credentials)
		request.Header.Set("X-NewsNext-Redirect", "error")
		var plan *browserRulePlan
		if rule.Action.Transport == networkExtensionBackground {
			current := rule.browserPlan(request.Method, request.URL)
			plan = &current
		}
		response, err = traceFetch(request, rule.Action.Transport, lease.ID, traces, func(request *http.Request) (*http.Response, error) {
			return s.browsers.fetch(request, lease, queue, plan, rule.Action.TabURL)
		})
	} else {
		response, err = traceFetch(request, networkDirect, "", traces, native.RoundTrip)
	}
	if err != nil {
		return response, err
	}
	switch response.StatusCode {
	case 301, 302, 303, 307, 308:
		response.Body.Close()
		return nil, fail("HTTP_ERROR", "Feed network rules do not follow redirects")
	}
	for name := range response.Header {
		if strings.HasPrefix(strings.ToLower(name), "x-newsnext-") {
			delete(response.Header, name)
		}
	}
	return response, nil
}
