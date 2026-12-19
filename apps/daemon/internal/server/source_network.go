package server

import (
	"cmp"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"

	"github.com/MoeForge/moego/json"
	"github.com/MoeForge/moego/regexp"
	whatwg "github.com/nationallibraryofnorway/whatwg-url/url"
	"golang.org/x/net/http/httpguts"
)

var wildcardNetworkHost = regexp.MustCompile(`^\*\.(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$`)
var forbiddenImageHeader = regexp.MustCompile(`^(?:host|cookie2?|set-cookie|authorization|connection|content-length|transfer-encoding|upgrade|te|trailer|proxy-.*|sec-.*|x-newsnext-.*)$`)

func sourceHTTPOrigin(address string) string {
	u, err := whatwg.Parse(address)
	if err != nil || u.Scheme() != "https" && u.Scheme() != "http" || u.Hostname() == "" || u.Username() != "" || u.Password() != "" {
		return ""
	}
	return u.Scheme() + "://" + u.Host()
}

func decodeSourceNetwork(feed Object) (network, images []feedNetworkRule, err error) {
	if err = json.Unmarshal(raw(feed["network"]), &network); err != nil || network == nil {
		return nil, nil, errors.New("Invalid network rules")
	}
	if feed["imageProxy"] != nil {
		if err = json.Unmarshal(raw(feed["imageProxy"]), &images); err != nil {
			return nil, nil, errors.New("Invalid image proxy options")
		}
	}
	return network, images, validateSourceNetwork(feed, network, images)
}

func validateSourceNetwork(feed Object, network, images []feedNetworkRule) error {
	secrets := array(feed["secrets"])
	if len(secrets) > 0 && !slices.ContainsFunc(network, feedNetworkRule.usesBrowser) {
		return errors.New("secrets requires an extension network rule")
	}
	if err := validateRequestRoutes("network", network); err != nil {
		return err
	}
	if err := validateRequestRoutes("imageProxy", images); err != nil {
		return err
	}
	for index, rule := range images {
		seen := map[string]bool{}
		for name, value := range rule.Headers {
			lower := strings.ToLower(name)
			if !httpguts.ValidHeaderFieldName(name) || forbiddenImageHeader.MatchString(lower) || seen[lower] || !httpguts.ValidHeaderFieldValue(value) {
				return fmt.Errorf("imageProxy.%d.headers has an invalid or duplicate header: %s", index, name)
			}
			seen[lower] = true
		}
	}
	for _, value := range secrets {
		secret := object(value)
		if secret["type"] != "localStorage" || secret["refreshWhen"] == nil {
			continue
		}
		origin := sourceHTTPOrigin(text(secret["origin"]))
		if secret["cache"] != false || !strings.HasPrefix(origin, "https://") || !slices.ContainsFunc(network, func(rule feedNetworkRule) bool {
			return rule.usesTab() && sourceHTTPOrigin(rule.Context) == origin
		}) {
			return fmt.Errorf("secrets.%s.refreshWhen requires cache: false and a same-origin HTTPS request tab", text(secret["key"]))
		}
	}
	return nil
}

// Validate route semantics once, after the manifest schema has checked the
// individual fields. Rule order determines which authorized transport is used.
func validateRequestRoutes(location string, rules []feedNetworkRule) error {
	type selector struct{ scheme, host, path, prefix, methods string }
	seen := make(map[selector]bool, len(rules))
	for index, rule := range rules {
		target := fmt.Sprintf("%s.%d", location, index)
		scheme := cmp.Or(rule.Scheme, "https")
		wildcard := strings.HasPrefix(rule.Host, "*.")
		if wildcard {
			if scheme != "https" || !wildcardNetworkHost.MatchString(rule.Host) {
				return fmt.Errorf("%s.host requires a DNS domain and the default HTTPS port for subdomain matching", target)
			}
		} else {
			origin := scheme + "://" + rule.Host
			if strings.HasPrefix(rule.Host, ".") || strings.Contains(rule.Host, "*") || sourceHTTPOrigin(origin) != origin {
				return fmt.Errorf("%s.host must be a canonical host with an optional port", target)
			}
		}
		if rule.Path != "" && rule.PathPrefix != "" {
			return fmt.Errorf("%s must choose one of path or pathPrefix", target)
		}
		if path := cmp.Or(rule.Path, rule.PathPrefix); path != "" {
			parsed, err := whatwg.ParseRef("https://example.test", path)
			if !strings.HasPrefix(path, "/") || strings.ContainsAny(path, "?#%\\{}") || strings.Contains(path, "//") || err != nil || parsed.Pathname() != path {
				return fmt.Errorf("%s requires a normalized literal path", target)
			}
		}
		methods := slices.Clone(rule.Methods)
		if len(methods) == 0 {
			methods = []string{http.MethodGet}
		}
		slices.Sort(methods)
		key := selector{scheme, rule.Host, rule.Path, rule.PathPrefix, strings.Join(methods, ",")}
		if seen[key] {
			return fmt.Errorf("%s: duplicate request selector", target)
		}
		seen[key] = true
		if rule.Transport == networkExtensionRender && (len(methods) != 1 || methods[0] != http.MethodGet || scheme != "https" || wildcard) {
			return fmt.Errorf("%s: extension.render requires GET on an exact HTTPS host", target)
		}
		if rule.Context != "" {
			if rule.Transport != networkExtensionFetch {
				return fmt.Errorf("%s.context requires extension.fetch", target)
			}
			if sourceHTTPOrigin(rule.Context) == "" {
				return fmt.Errorf("%s.context must be an HTTP(S) URL without embedded credentials", target)
			}
		}
		if rule.Credentials != "" && (rule.Transport != networkExtensionFetch || scheme != "https" || wildcard) {
			return fmt.Errorf("%s.credentials requires extension.fetch with an exact HTTPS host", target)
		}
	}
	return nil
}
