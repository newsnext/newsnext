package server

import (
	"net/http"
	"net/url"
	"slices"
	"sort"
	"strings"
)

func imageHeaders(address *url.URL, rules []Object) http.Header {
	matches := []Object{}
	domain := func(host, pattern string) bool {
		pattern = strings.ToLower(pattern)
		return host == pattern || strings.HasSuffix(host, "."+pattern)
	}
	for _, rule := range rules {
		action, condition := object(rule["action"]), object(rule["condition"])
		if action["type"] != "modifyHeaders" || len(array(action["requestHeaders"])) == 0 {
			continue
		}
		valid := false
		for _, pattern := range stringArray(condition["requestDomains"]) {
			valid = valid || domain(strings.ToLower(address.Hostname()), pattern)
		}
		for _, pattern := range stringArray(condition["excludedRequestDomains"]) {
			if domain(strings.ToLower(address.Hostname()), pattern) {
				valid = false
			}
		}
		if condition["resourceTypes"] != nil && !slices.Contains(stringArray(condition["resourceTypes"]), "image") {
			valid = false
		}
		if slices.Contains(stringArray(condition["excludedResourceTypes"]), "image") {
			valid = false
		}
		for key := range condition {
			if !slices.Contains([]string{"requestDomains", "excludedRequestDomains", "resourceTypes", "excludedResourceTypes"}, key) {
				valid = false
			}
		}
		if valid {
			matches = append(matches, rule)
		}
	}
	priority := func(rule Object) float64 {
		if rule["priority"] == nil {
			return 1
		}
		return number(rule["priority"])
	}
	sort.SliceStable(matches, func(a, b int) bool { return priority(matches[a]) > priority(matches[b]) })
	headers := http.Header{}
	operations := map[string]string{}
	seen := map[string]bool{}
	for _, rule := range matches {
		signature := canonical(rule)
		if seen[signature] {
			continue
		}
		seen[signature] = true
		for _, value := range array(object(rule["action"])["requestHeaders"]) {
			modification := object(value)
			name, operation := strings.ToLower(text(modification["header"])), text(modification["operation"])
			previous := operations[name]
			if previous == "remove" || (previous != "" && operation != "append") {
				continue
			}
			switch operation {
			case "remove":
				headers.Del(name)
			case "append":
				headers.Add(name, text(modification["value"]))
			case "set":
				headers.Set(name, text(modification["value"]))
			}
			operations[name] = operation
		}
	}
	return headers
}
func (s *Server) applyImageHeaders(request *http.Request) {
	rules := []Object{}
	for _, feed := range sortedFeeds(s.catalog.Feeds()) {
		for _, value := range array(feed["requestRules"]) {
			rules = append(rules, object(value))
		}
	}
	request.Header = imageHeaders(request.URL, rules)
}
