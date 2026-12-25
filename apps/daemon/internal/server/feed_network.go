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

	"newsnext/server/internal/requestpolicy"
)

const (
	networkDirect          = "direct"
	networkExtensionFetch  = "extension.fetch"
	networkExtensionRender = "extension.render"
)

type feedNetworkRule struct {
	Host        string   `json:"host"`
	Scheme      string   `json:"scheme,omitempty"`
	Path        string   `json:"path,omitempty"`
	PathPrefix  string   `json:"pathPrefix,omitempty"`
	Methods     []string `json:"methods,omitempty"`
	Transport   string   `json:"transport,omitempty"`
	Context     string   `json:"context,omitempty"`
	WaitFor     string   `json:"waitFor,omitempty"`
	Credentials string   `json:"credentials,omitempty"`
	// Only imageProxy entries carry headers. Feed network rules select the transport.
	Headers map[string]string `json:"headers,omitempty"`
}

func networkHost(address *url.URL) string {
	host := strings.ToLower(address.Host)
	if address.Scheme == "http" && address.Port() == "80" || address.Scheme == "https" && address.Port() == "443" {
		host = host[:strings.LastIndexByte(host, ':')]
	}
	return host
}

func networkOrigin(address *url.URL) string {
	return address.Scheme + "://" + networkHost(address)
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
	host := networkHost(address)
	hostname := strings.ToLower(address.Hostname())
	var first *feedNetworkRule
	for i := range rules {
		rule := &rules[i]
		methods := rule.Methods
		if len(methods) == 0 {
			methods = []string{http.MethodGet}
		}
		if !slices.Contains(methods, method) {
			continue
		}
		if cmp.Or(rule.Scheme, "https") != address.Scheme {
			continue
		}
		if domain, wildcard := strings.CutPrefix(rule.Host, "*."); wildcard {
			if host != hostname || hostname != domain && !strings.HasSuffix(hostname, "."+domain) {
				continue
			}
		} else if host != rule.Host {
			continue
		}
		if ambiguousPath {
			// Check every applicable path restriction before accepting an ambiguous path.
			if rule.Path != "" || rule.PathPrefix != "" {
				return nil, invalid("Ambiguous Feed network path")
			}
			if first == nil {
				first = rule
			}
			continue
		}
		if rule.Path != "" && rule.Path != path {
			continue
		}
		if rule.PathPrefix != "" {
			prefix := strings.TrimSuffix(rule.PathPrefix, "/")
			if path != rule.PathPrefix && !strings.HasPrefix(path, prefix+"/") {
				continue
			}
		}
		return rule, nil
	}
	return first, nil
}

func (rule feedNetworkRule) usesBrowser() bool {
	return rule.Transport == networkExtensionFetch || rule.Transport == networkExtensionRender
}

func (rule feedNetworkRule) usesTab() bool {
	return rule.Transport == networkExtensionFetch && rule.Context != ""
}

func validateNetworkAccess(owner, method string, address *url.URL, rule *feedNetworkRule, hasSecrets bool) error {
	if rule == nil {
		return invalid(fmt.Sprintf("%q has no network rule for %s %s%s", owner, method, networkOrigin(address), address.EscapedPath()))
	}
	if rule.Transport == networkExtensionRender && (method != http.MethodGet || address.Scheme != "https" || rule.Host != networkHost(address) || rule.Credentials != "" || rule.Context != "") {
		return invalid("extension.render requires GET on an exact HTTPS host without credentials or context")
	}
	if hasSecrets && !rule.usesBrowser() {
		return invalid("Feed loader with declared secrets requires an extension transport")
	}
	return nil
}

func backgroundRequestPlan(request *http.Request) (*browserRulePlan, error) {
	var changes []any
	for _, name := range []string{"Origin", "Referer", "User-Agent"} {
		values := request.Header.Values(name)
		if len(values) == 0 {
			continue
		}
		if len(values) != 1 || len(values[0]) > 2048 || strings.IndexFunc(values[0], func(r rune) bool {
			return r < 32 && r != '\t' || r == 127
		}) >= 0 {
			return nil, invalid("Invalid browser request header: " + name)
		}
		changes = append(changes, Object{"header": name, "operation": "set", "value": values[0]})
		request.Header.Del(name)
	}
	if len(changes) == 0 {
		return nil, nil
	}
	address := request.URL
	path := address.EscapedPath()
	if path == "" {
		path = "/"
	}
	condition := Object{
		"regexFilter":              "^" + regexp.QuoteMeta(networkOrigin(address)+path) + `(\?|$)`,
		"isUrlFilterCaseSensitive": true,
		"requestMethods":           []string{strings.ToLower(request.Method)},
	}
	rules := []any{Object{
		"condition": condition,
		"action":    Object{"type": "modifyHeaders", "requestHeaders": changes},
	}}
	return &browserRulePlan{rules: rules, revision: fingerprint("browser-rules", rules)}, nil
}

func (s *Server) networkFetch(owner string, rules []feedNetworkRule, lease *BrowserLease, traces *fetchDiagnostics, hasSecrets bool, onTabHTTPError func(string, int)) requestpolicy.Fetch {
	var count atomic.Int32
	return func(request *http.Request, options requestpolicy.Options) (*http.Response, error) {
		rule, err := matchFeedNetwork(rules, request.Method, request.URL)
		if err != nil {
			if request.Body != nil {
				request.Body.Close()
			}
			return nil, err
		}
		retries := requestpolicy.DefaultRetries
		if rule != nil && rule.Transport == networkExtensionRender {
			// Rendering navigates a tab and can execute page scripts again.
			retries = 0
		}
		return options.Do(request, func(request *http.Request) (*http.Response, error) {
			err := validateNetworkAccess(owner, request.Method, request.URL, rule, hasSecrets)
			if err == nil && count.Add(1) > 64 {
				err = invalid("Execution exceeds 64 network requests")
			}
			if err != nil {
				if request.Body != nil {
					request.Body.Close()
				}
				return nil, err
			}
			response, err := s.sendNetworkRequest(request, rule, lease, s.httpClient.Transport, s.networkQueue, traces)
			if onTabHTTPError != nil && err == nil && response.StatusCode >= http.StatusBadRequest && rule.usesTab() {
				onTabHTTPError(rule.Context, response.StatusCode)
			}
			return response, err
		}, retries)
	}
}

// The caller owns matching, cancellation and caching. Loaders, Actions
// and images reach the wire through this dispatcher.
func (s *Server) sendNetworkRequest(request *http.Request, rule *feedNetworkRule, lease *BrowserLease, native http.RoundTripper, queue *requestQueue, traces *fetchDiagnostics) (*http.Response, error) {
	request = request.Clone(request.Context())
	request.Host = request.URL.Host
	for name := range request.Header {
		lower := strings.ToLower(name)
		if strings.HasPrefix(lower, "x-newsnext-") || lower == "cookie" || lower == "cookie2" || lower == "host" {
			delete(request.Header, name)
		}
	}
	var response *http.Response
	var err error
	if rule.usesBrowser() {
		if lease == nil || s.browsers == nil {
			if request.Body != nil {
				request.Body.Close()
			}
			return nil, fail("BROWSER_DISCONNECTED", "Browser is unavailable")
		}
		options := browserFetchOptions{credentials: rule.Credentials, contextURL: rule.Context}
		if rule.Transport == networkExtensionRender {
			// moejs supplies this default even when the loader has no headers.
			if accept := request.Header.Values("Accept"); len(accept) == 1 && accept[0] == "*/*" {
				request.Header.Del("Accept")
			}
			if len(request.Header) != 0 || request.Body != nil && request.Body != http.NoBody {
				if request.Body != nil {
					request.Body.Close()
				}
				return nil, invalid("extension.render does not accept request headers or a body")
			}
			options.render = Object{"waitFor": rule.WaitFor}
		} else if rule.Context == "" {
			options.plan, err = backgroundRequestPlan(request)
			if err != nil {
				if request.Body != nil {
					request.Body.Close()
				}
				return nil, err
			}
		}
		response, err = traceFetch(request, rule.Transport, lease.ID, traces, func(request *http.Request) (*http.Response, error) {
			return s.browsers.fetch(request, lease, queue, options)
		})
	} else {
		response, err = traceFetch(request, networkDirect, "", traces, native.RoundTrip)
	}
	if err != nil {
		s.logConnectionReset(err)
		return response, err
	}
	switch response.StatusCode {
	case 301, 302, 303, 307, 308:
		response.Body.Close()
		return nil, fail("HTTP_ERROR", "Network rules do not follow redirects")
	}
	for name := range response.Header {
		if strings.HasPrefix(strings.ToLower(name), "x-newsnext-") {
			delete(response.Header, name)
		}
	}
	return response, nil
}
