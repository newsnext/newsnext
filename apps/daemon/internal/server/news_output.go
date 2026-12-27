package server

import (
	"bytes"
	"cmp"
	"context"
	"maps"

	"github.com/MoeForge/moego/json"
	"newsnext/server/protocol"
)

// Widget and extension outputs can contain named pages, bare NewsItems or
// history envelopes. Only project recognizable items, never arbitrary strings.
type newsOutput struct {
	rules  newsRules
	cards  map[string]*itemFilter
	feeds  map[string]*itemFilter
	global *itemFilter
}

func (s *Server) newsOutput(ctx context.Context, rules newsRules, data ApplicationData) (newsOutput, error) {
	out := newsOutput{rules: rules}
	if len(rules.entries) == 0 {
		return out, nil
	}
	if len(rules.scopes) == 0 {
		out.global = rules.filter("", "", "")
		return out, nil
	}
	out.feeds = make(map[string]*itemFilter)
	if data.LiveCards == nil {
		data = s.workspace.readData()
	}
	cards, err := scopedCards(data, nil, nil)
	if err != nil {
		return out, err
	}
	out.cards, err = s.cardFilters(ctx, cards, rules)
	return out, err
}

func (o newsOutput) filter(entry Object, inherited *itemFilter) *itemFilter {
	if o.feeds == nil {
		return o.global
	}
	id := text(entry["cardId"])
	if f, known := o.cards[id]; known {
		return f
	}
	feed := text(entry["feedId"])
	if feed == "" {
		descriptor, _ := entry["feed"].(Object)
		identity, _ := entry["identity"].(Object)
		feed = cmp.Or(text(descriptor["id"]), text(entry["sourceId"]), text(identity["sourceId"]))
	}
	if id != "" || feed != "" && entry["metadata"] != nil && o.rules.scopes["cardTitle"] {
		return o.rules.filter(feed, id, protocol.DisplayTitle(object(entry["metadata"])["title"]))
	}
	if feed == "" && inherited != nil {
		return inherited
	}
	if f, ok := o.feeds[feed]; ok {
		return f
	}
	f := o.rules.filter(feed, "", "")
	o.feeds[feed] = f
	return f
}

// Reuse the Widget's resolved titles and rules in its history queries.
func (o newsOutput) searchFilters(cards []scopedCard) map[string]*itemFilter {
	if len(o.rules.entries) == 0 {
		return nil
	}
	filters := make(map[string]*itemFilter)
	for _, card := range cards {
		if f := cmp.Or(o.cards[card.ID], o.global); f != nil {
			filters[card.ID] = f
		}
	}
	return filters
}

func newsValue(entry Object) Object {
	if value, ok := entry["value"]; ok {
		return object(value)
	}
	return entry
}

func (o newsOutput) project(value any) any {
	if len(o.rules.entries) == 0 {
		return value
	}
	projected, _ := o.walk(value, nil, nil)
	return projected
}

// A live-card preset displays either the root page or one named query.
// Count removals only on that page while filtering the entire output once.
type widgetPage struct {
	query   string
	blocked int
}

func (o newsOutput) walk(value any, parent *itemFilter, page *widgetPage) (any, bool) {
	switch v := value.(type) {
	case []any:
		var result []any
		for i, entry := range v {
			item, changed := o.walk(entry, parent, nil)
			if changed && result == nil {
				result = make([]any, i, len(v))
				copy(result, v[:i])
			}
			if result != nil && (!changed || item != nil) {
				result = append(result, item)
			}
		}
		if result != nil {
			return result, true
		}
	case Object:
		f := o.filter(v, parent)
		// An envelope and its value describe one item. Avoid rematching
		// its fields as nested news or dropping an unrelated metadata object.
		if item := newsValue(v); page == nil && item["title"] != nil && (v["value"] != nil || text(item["url"]) != "") {
			if f.blocks(item) {
				return nil, true
			}
			return v, false
		}
		var result Object
		for key, entry := range v {
			var projected any
			var changed bool
			switch {
			case page != nil && page.query == "" && key == "items":
				projected, page.blocked = filterItems(array(entry), func(row any) bool {
					item := object(row)
					return o.filter(item, f).blocks(newsValue(item))
				})
				changed = page.blocked > 0
			case page != nil && page.query != "" && key == page.query:
				var selected widgetPage
				projected, changed = o.walk(entry, f, &selected)
				page.blocked = selected.blocked
			default:
				projected, changed = o.walk(entry, f, nil)
			}
			if changed {
				if result == nil {
					result = maps.Clone(v)
				}
				result[key] = projected
			}
		}
		if result != nil {
			return result, true
		}
	}
	return value, false
}

func (o newsOutput) widget(view Object, data any, errors []any, at int64) Object {
	result := Object{"data": data, "errors": errors, "refreshedAt": at}
	if len(o.rules.entries) == 0 {
		return result
	}
	var page *widgetPage
	if view["preset"] == "live-card" {
		page = &widgetPage{query: text(view["query"])}
	}
	result["data"], _ = o.walk(data, nil, page)
	if page != nil && page.blocked > 0 {
		result["blockedCount"] = page.blocked
	}
	return result
}

func (s *Server) projectNews(ctx context.Context, value any) (any, error) {
	result, _, err := s.projectNewsValue(ctx, value)
	return result, err
}

func (s *Server) projectNewsValue(ctx context.Context, value any) (any, bool, error) {
	rules := s.newsRules()
	if len(rules.entries) == 0 {
		return value, false, nil
	}
	switch value.(type) {
	case []any, Object:
	default:
		return value, false, nil
	}
	output, err := s.newsOutput(ctx, rules, ApplicationData{})
	if err != nil {
		return nil, false, err
	}
	result, changed := output.walk(value, nil, nil)
	return result, changed, nil
}

func (s *Server) projectCache(ctx context.Context, entries map[string]CacheEntry) error {
	rules := s.newsRules()
	if len(entries) == 0 || len(rules.entries) == 0 {
		return nil
	}
	output, err := s.newsOutput(ctx, rules, ApplicationData{})
	if err != nil {
		return err
	}
	for key, entry := range entries {
		if !bytes.Contains(entry.Value, []byte(`"title"`)) {
			continue
		}
		var value any
		if err := json.Unmarshal(entry.Value, &value); err != nil {
			return err
		}
		if result, changed := output.walk(value, nil, nil); changed {
			entry.Value = raw(result)
			entries[key] = entry
		}
	}
	return nil
}
