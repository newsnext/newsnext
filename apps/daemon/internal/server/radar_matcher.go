package server

import (
	"cmp"
	"context"
	"slices"
	"strings"

	whatwg "github.com/nationallibraryofnorway/whatwg-url/url"

	"newsnext/server/internal/feedvalue"
)

type radarMatcher map[string][]*radarRule

func (m radarMatcher) add(rules []*radarRule) {
	for _, r := range rules {
		for _, host := range r.hosts {
			m[host] = append(m[host], r)
		}
	}
}

type radarLocation struct {
	path  []string
	query Object
}

func radarQuery(u *whatwg.Url) Object {
	values := Object{}
	u.SearchParams().Iterate(func(pair *whatwg.NameValuePair) {
		if v := strings.TrimFunc(pair.Value, feedvalue.Whitespace); v != "" {
			values[pair.Name] = v
		} else {
			delete(values, pair.Name)
		}
	})
	return values
}

// A hash may carry a usable query even when its path contains empty segments.
func radarHash(u *whatwg.Url) (radarLocation, bool) {
	hash := u.Fragment()
	path, query := "/", hash
	switch {
	case strings.HasPrefix(hash, "/"):
		path, query, _ = strings.Cut(hash, "?")
	case strings.HasPrefix(hash, "?"):
		query = hash[1:]
	case !strings.Contains(hash, "="):
		return radarLocation{}, false
	}
	// Use the URL form decoder for duplicate keys, plus signs and malformed escapes.
	u.SetSearch("?" + strings.TrimPrefix(query, "?"))
	return radarLocation{radarPathParts(path), radarQuery(u)}, true
}

func (r *radarRule) match(ctx context.Context, location radarLocation) (Object, radarSpecificity, error) {
	var rank radarSpecificity
	for _, key := range r.requiredQuery {
		if location.query[key] == nil {
			return nil, rank, nil
		}
	}
	for _, p := range r.exclude {
		if values, err := p.match(ctx, location.path); err != nil || values != nil {
			return nil, rank, err
		}
	}
	var path Object
	if len(r.include) == 0 {
		path = Object{}
	}
	for _, p := range r.include {
		if path != nil && slices.Compare(p.rank[:], rank[:]) <= 0 {
			continue
		}
		values, err := p.match(ctx, location.path)
		if err != nil {
			return nil, rank, err
		}
		if values == nil {
			continue
		}
		if actual := p.matchedRank(values); path == nil || slices.Compare(actual[:], rank[:]) > 0 {
			path, rank = values, actual
		}
	}
	if len(r.requiredQuery) > 0 {
		rank[radarScope], rank[radarQueryCount] = 2, len(r.requiredQuery)
	}
	for k, v := range path {
		path[k] = strings.TrimFunc(text(v), feedvalue.Whitespace)
	}
	return path, rank, nil
}

func (r *radarRule) patch(ctx context.Context, input, path, query Object, url string) (Object, error) {
	definitions := object(r.feed["params"])
	scope := Object{"radar": Object{"page": Object{"title": text(input["title"])}, "path": path, "query": query}}
	values := Object{}
	for key, value := range path {
		if value != "" && definitions[key] != nil && r.params[key] == nil {
			values[key] = value
		}
	}
	for key, render := range r.params {
		value, err := render(scope)
		if err != nil {
			return nil, err
		}
		if strings.TrimFunc(value, feedvalue.Whitespace) != "" {
			values[key] = value
		}
	}
	for _, param := range r.pageParams {
		delete(values, param.name)
		if v := object(input["pageParamValues"])[param.key]; v != nil && strings.TrimFunc(feedvalue.String(v), feedvalue.Whitespace) != "" {
			values[param.name] = v
		}
	}
	// Only explicit values belong in the patch. Defaults are for rendering.
	resolved, err := normalizeFeedParams(ctx, r.feed, values)
	if err != nil {
		return nil, err
	}
	for key := range values {
		values[key] = resolved[key]
	}
	patch := Object{"params": values}
	if r.metadata != nil {
		scope["feed"] = feedTemplateParams(definitions, resolved)
		metadata, err := r.metadata.render(ctx, scope, object(input["pageSelections"]), url, text(object(r.feed["source"])["baseUrl"]))
		if err != nil {
			return nil, err
		}
		if len(metadata) > 0 {
			patch["metadata"] = metadata
		}
	}
	return patch, nil
}

type radarSuggestion struct {
	rule  *radarRule
	rank  radarSpecificity
	value Object
}

func (s radarSuggestion) compare(other radarSuggestion) int {
	if n := slices.Compare(s.rank[:], other.rank[:]); n != 0 {
		return n
	}
	return cmp.Compare(s.rule.priority, other.rule.priority)
}

func (m radarMatcher) plan(ctx context.Context, input Object) (Object, error) {
	plan := Object{"pageQueries": []any{}, "pageParams": []any{}}
	matches, err := m.match(ctx, input, plan)
	plan["count"] = len(matches)
	return plan, err
}

func (m radarMatcher) suggestions(ctx context.Context, input Object) ([]any, error) {
	matches, err := m.match(ctx, input, nil)
	if err != nil {
		return nil, err
	}
	slices.SortStableFunc(matches, func(a, b radarSuggestion) int { return b.compare(a) })
	results := make([]any, len(matches))
	for i, match := range matches {
		results[i] = match.value
	}
	return results, nil
}

// Page reads depend on the location alone. A required value can arrive only
// after inspection, so collect reads even when the provisional patch fails.
func (m radarMatcher) match(ctx context.Context, input, plan Object) ([]radarSuggestion, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	u, err := whatwg.Parse(text(input["url"]))
	if err != nil {
		return nil, nil
	}
	rules := m[radarHost(u.Hostname())]
	if len(rules) == 0 {
		return nil, nil
	}
	url := u.Href(false)
	location := radarLocation{radarPathParts(u.Pathname()), radarQuery(u)}
	hash, hasHash := radarHash(u)
	queries, params := map[string]bool{}, map[string]int{}
	indexes := map[string]int{}
	var matches []radarSuggestion
	for _, r := range rules {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		target := location
		if r.hash {
			if !hasHash {
				continue
			}
			target = hash
		}
		path, rank, err := r.match(ctx, target)
		if err != nil {
			return nil, err
		}
		if path == nil {
			continue
		}
		if plan != nil {
			if r.metadata != nil {
				for _, read := range r.metadata.queries {
					if !queries[read.key] {
						queries[read.key] = true
						plan["pageQueries"] = append(array(plan["pageQueries"]), read.query)
					}
				}
			}
			for _, param := range r.pageParams {
				read := Object{"key": param.key, "query": param.query}
				list := array(plan["pageParams"])
				if i, exists := params[param.key]; exists {
					list[i] = read
				} else {
					params[param.key] = len(list)
					plan["pageParams"] = append(list, read)
				}
			}
		}
		patch, err := r.patch(ctx, input, path, target.query, url)
		if err != nil {
			continue
		}
		feedID := text(r.feed["id"])
		id := fingerprint("radar-suggestion", []any{r.id, feedID, patch})
		s := radarSuggestion{r, rank, Object{"id": id, "ruleId": r.id, "feedId": feedID, "patch": patch, "feed": r.feed}}
		if i, exists := indexes[id]; exists {
			if s.compare(matches[i]) > 0 {
				matches[i] = s
			}
		} else {
			indexes[id] = len(matches)
			matches = append(matches, s)
		}
	}
	return matches, ctx.Err()
}
