package server

import (
	"context"
	"fmt"
	"maps"
	"math"
	"slices"
	"strings"

	whatwg "github.com/nationallibraryofnorway/whatwg-url/url"

	"newsnext/server/internal/feedvalue"
)

// The Feed schema has already checked the shape. Compile only the semantics
// shared by explicit Source validation and the native Radar index.
type radarRule struct {
	feed                 Object
	id                   string
	priority             float64
	hosts, requiredQuery []string
	hash                 bool
	include, exclude     []radarPattern
	params               map[string]func(Object) (string, error)
	pageParams           []radarPageParam
	metadata             *radarMetadata
}

type radarPageParam struct {
	name, key string
	query     Object
}

func radarHost(host string) string {
	return strings.TrimPrefix(strings.ToLower(host), "www.")
}

func compileRadarRules(ctx context.Context, feed Object) ([]*radarRule, error) {
	entries, explicit := feed["radar"]
	if !explicit && len(object(feed["params"])) == 0 {
		metadata, err := resolveFeedMetadata(ctx, feed, nil)
		if err != nil {
			return nil, ctx.Err()
		}
		home, err := whatwg.Parse(text(metadata["url"]))
		if err != nil || home.Hostname() == "" || (home.Scheme() != "http" && home.Scheme() != "https") {
			return nil, nil
		}
		return []*radarRule{{feed: feed, id: "default-home-origin", hosts: []string{radarHost(home.Hostname())}}}, nil
	}
	var rules []*radarRule
	var firstErr error
	for i, entry := range array(entries) {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		rule, err := compileRadarRule(ctx, feed, object(entry), fmt.Sprintf("%s.radar.%d", text(feed["id"]), i))
		if err != nil {
			// Report broken rules during validation without hiding healthy siblings
			// or disabling an otherwise usable Feed at runtime.
			if firstErr == nil {
				firstErr = err
			}
			continue
		}
		rules = append(rules, rule)
	}
	return rules, firstErr
}

func compileRadarRule(ctx context.Context, feed, entry Object, location string) (*radarRule, error) {
	match := object(entry["match"])
	r := &radarRule{feed: feed, id: text(entry["id"]), priority: number(entry["priority"]), hash: match["location"] == "hash"}
	if math.Trunc(r.priority) != r.priority || math.Abs(r.priority) > 1<<53-1 {
		return nil, fmt.Errorf("%s.priority must be a safe integer", location)
	}
	for _, host := range stringArray(match["hosts"]) {
		if strings.TrimFunc(host, feedvalue.Whitespace) == "" {
			return nil, fmt.Errorf("%s.match must be a structured Radar match", location)
		}
		r.hosts = append(r.hosts, radarHost(host))
	}
	if len(r.hosts) == 0 {
		return nil, fmt.Errorf("%s.match must be a structured Radar match", location)
	}
	slices.Sort(r.hosts)
	r.hosts = slices.Compact(r.hosts)
	if keys, ok := match["query"]; ok {
		seen := map[string]bool{}
		r.requiredQuery = stringArray(keys)
		for _, key := range r.requiredQuery {
			if key != "" {
				seen[key] = true
			}
		}
		if len(seen) == 0 || len(seen) != len(r.requiredQuery) {
			return nil, fmt.Errorf("%s.match.query must be a non-empty array of unique query keys", location)
		}
	}
	paths := match["paths"]
	include, includeLocation := paths, location+".match.paths"
	if config, ok := paths.(Object); ok {
		include, includeLocation = config["include"], includeLocation+".include"
	}
	var err error
	r.include, err = compileRadarPatterns(ctx, stringArray(include), includeLocation)
	if err != nil {
		return nil, err
	}
	r.exclude, err = compileRadarPatterns(ctx, stringArray(object(paths)["exclude"]), location+".match.paths.exclude")
	if err != nil {
		return nil, err
	}
	patch, params := object(entry["patch"]), object(feed["params"])
	paramsPatch := object(patch["params"])
	r.params = make(map[string]func(Object) (string, error), len(paramsPatch))
	for _, key := range slices.Sorted(maps.Keys(paramsPatch)) {
		value := paramsPatch[key]
		path := location + ".patch.params." + key
		if params[key] == nil {
			return nil, fmt.Errorf("%s references an undeclared Feed parameter", path)
		}
		if template, ok := value.(string); ok {
			if !isInputTemplate(template) {
				if _, err := parseFeedParam(ctx, object(params[key]), template); err != nil {
					return nil, fmt.Errorf("%s: %w", path, err)
				}
			}
			r.params[key], err = compileLoaderTemplate(template, params, path, "radarParams", false)
			if err != nil {
				return nil, err
			}
		} else {
			r.pageParams = append(r.pageParams, radarPageParam{name: key, key: text(feed["id"]) + ":" + r.id + ":" + key, query: object(value)})
		}
	}
	if metadata, ok := patch["metadata"].(Object); ok {
		r.metadata, err = compileRadarMetadata(metadata, params, location+".patch.metadata")
		if err != nil {
			return nil, err
		}
	}
	return r, nil
}
