package server

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"unicode"

	"github.com/MoeForge/moego/json"
	"github.com/MoeForge/moego/regexp"
	"newsnext/server/protocol"
)

// Published with the Workspace settings. Readers share the immutable matchers
// across cards, history pages and Widget results.
type newsRules struct {
	entries []newsRule
	scopes  map[string]bool // Non-global scopes that need origin information.
	key     string
}

type newsRule struct {
	protocol.BlockRule
	pattern, targetPattern *regexp.Regexp
}

func compileBlockRules(data ApplicationData, value any) (newsRules, error) {
	if err := validate("settings.blockRules", value); err != nil {
		return newsRules{}, err
	}
	var rules []newsRule
	if err := json.Unmarshal(raw(value), &rules); err != nil {
		return newsRules{}, invalid(err.Error())
	}
	if len(rules) == 0 {
		return newsRules{}, nil
	}
	scopes := make(map[string]bool)
	seen := make(map[protocol.BlockRule]bool)
	for i := range rules {
		r := &rules[i]
		if strings.TrimSpace(r.Text) == "" || !r.Regex && strings.TrimSpace(r.Text) != r.Text ||
			!r.TargetRegex && strings.TrimSpace(r.Target) != r.Target ||
			strings.ContainsFunc(r.Text, unicode.IsControl) || strings.ContainsFunc(r.Target, unicode.IsControl) ||
			(r.Scope == "all") != (strings.TrimSpace(r.Target) == "") || r.TargetRegex && r.Scope != "cardTitle" {
			return newsRules{}, invalid("Invalid block rule")
		}
		switch r.Scope {
		case "liveCard":
			if _, ok := data.LiveCards[r.Target]; !ok {
				return newsRules{}, invalid("Unknown LiveCard")
			}
		case "source":
			if strings.Contains(r.Target, ":") {
				return newsRules{}, invalid("Invalid Source ID")
			}
		case "feed":
			if source, feed, _ := strings.Cut(r.Target, ":"); source == "" || feed == "" {
				return newsRules{}, invalid("Invalid Feed ID")
			}
		}
		if r.Scope != "all" {
			scopes[r.Scope] = true
		}
		r.BlockRule = r.MatchKey()
		if seen[r.BlockRule] {
			return newsRules{}, invalid("Duplicate block rule")
		}
		seen[r.BlockRule] = true
		var err error
		if r.Regex {
			r.pattern, err = protocol.CompileBlockPattern(r.Text)
			if err != nil {
				return newsRules{}, invalid("Invalid block expression: " + err.Error())
			}
		}
		if r.TargetRegex {
			r.targetPattern, err = protocol.CompileBlockPattern(r.Target)
			if err != nil {
				return newsRules{}, invalid("Invalid card title expression: " + err.Error())
			}
		}
	}
	return newsRules{entries: rules, scopes: scopes, key: fingerprint("widget-block-rules", rules)}, nil
}

func (s *Server) newsRules() newsRules {
	w := s.workspace
	if w == nil {
		return newsRules{}
	}
	w.mu.RLock()
	defer w.mu.RUnlock()
	return w.rules
}

type itemFilter struct{ title, content, info fieldMatcher }

type fieldMatcher struct {
	literals []string
	patterns []*regexp.Regexp
}

func (m *fieldMatcher) add(r newsRule) {
	if r.pattern != nil {
		m.patterns = append(m.patterns, r.pattern)
	} else {
		m.literals = append(m.literals, r.Text)
	}
}

func (m fieldMatcher) active() bool { return len(m.literals) > 0 || len(m.patterns) > 0 }

func (m fieldMatcher) matches(value string) bool {
	if value == "" {
		return false
	}
	if len(m.literals) > 0 {
		folded := strings.ToLower(value)
		for _, word := range m.literals {
			if strings.Contains(folded, word) {
				return true
			}
		}
	}
	return slices.ContainsFunc(m.patterns, func(re *regexp.Regexp) bool { return re.MatchString(value) })
}

func (rules newsRules) filter(feedID, cardID, title string) *itemFilter {
	if len(rules.entries) == 0 {
		return nil
	}
	source, _, _ := strings.Cut(feedID, ":")
	var f *itemFilter
	for _, rule := range rules.entries {
		target := rule.Target
		switch rule.Scope {
		case "source":
			if source != target {
				continue
			}
		case "feed":
			if feedID != target {
				continue
			}
		case "liveCard":
			if cardID != target {
				continue
			}
		case "cardTitle":
			if title == "" {
				continue
			}
			if rule.targetPattern != nil {
				if !rule.targetPattern.MatchString(title) {
					continue
				}
			} else if !strings.Contains(strings.ToLower(title), target) {
				continue
			}
		case "all":
		default:
			continue
		}
		if f == nil {
			f = &itemFilter{}
		}
		field := rule.Field
		if field == "all" || field == "title" {
			f.title.add(rule)
		}
		if field == "all" || field == "content" {
			f.content.add(rule)
		}
		if field == "all" || field == "info" {
			f.info.add(rule)
		}
	}
	return f
}

// Only match information that the item view displays, including named entities.
func (m fieldMatcher) matchesInfo(entry any) bool {
	switch value := entry.(type) {
	case []any:
		for _, member := range value {
			if m.matches(text(object(member)["name"])) {
				return true
			}
		}
	case Object:
		if name, ok := value["name"]; ok {
			return m.matches(text(name))
		}
		if boolean(value["hidden"]) || value["value"] == nil {
			return false
		}
		if display, ok := value["text"].(string); ok {
			return m.matches(display)
		}
		return m.matchesInfo(value["value"])
	case string, float64, bool:
		return m.matches(fmt.Sprint(value))
	}
	return false
}

func (f *itemFilter) blocks(item Object) bool {
	if f == nil {
		return false
	}
	if f.title.active() && f.title.matches(protocol.DisplayTitle(item["title"])) {
		return true
	}
	if f.content.active() {
		content := object(item["content"])
		if f.content.matches(text(content["text"])) || f.content.matches(text(content["markdown"])) {
			return true
		}
	}
	if f.info.active() {
		for _, entry := range object(item["info"]) {
			if f.info.matchesInfo(entry) {
				return true
			}
		}
	}
	return false
}

// Copy on the first removal so shared caches and snapshots stay intact.
func filterItems[T any](items []T, blocked func(T) bool) ([]T, int) {
	var visible []T
	for i, item := range items {
		if blocked(item) {
			if visible == nil {
				visible = make([]T, i, len(items)-1)
				copy(visible, items)
			}
		} else if visible != nil {
			visible = append(visible, item)
		}
	}
	if visible == nil {
		return items, 0
	}
	return visible, len(items) - len(visible)
}

// Entries are owned by this response. The shared raw collection is untouched.
func (f *itemFilter) project(content Object) {
	if f == nil {
		return
	}
	items := content["items"].([]FeedEntry)
	visible := slices.DeleteFunc(items, func(row FeedEntry) bool { return f.blocks(object(row.Value)) })
	if blocked := len(items) - len(visible); blocked > 0 {
		content["items"] = visible
		content["blockedCount"] = blocked
	}
}

func blockCardTitle(card Card, metadata Object) string {
	if v := protocol.DisplayTitle(object(card.Patch["metadata"])["title"]); v != "" {
		return v
	}
	if v := protocol.DisplayTitle(metadata["title"]); v != "" {
		return v
	}
	if v := protocol.DisplayTitle(card.Metadata["title"]); v != "" {
		return v
	}
	return text(card.Source["title"])
}

func (rules newsRules) forFeed(result FeedResult) *itemFilter {
	if len(rules.entries) == 0 {
		return nil
	}
	card := Card{Metadata: object(result.Feed["metadata"]), Source: object(result.Feed["source"])}
	return rules.filter(text(result.Feed["id"]), "", blockCardTitle(card, result.Metadata))
}

func (s *Server) outputFeed(load Load, err error) (Object, error) {
	if err != nil {
		return nil, err
	}
	result, err := load.collection(true)
	if err != nil {
		return nil, err
	}
	s.newsRules().forFeed(load.Result).project(result)
	result["feed"] = load.Result.Feed
	if len(load.Result.Metadata) > 0 {
		result["metadata"] = load.Result.Metadata
	}
	if len(load.Result.DefaultedFields) > 0 {
		result["defaultedFields"] = load.Result.DefaultedFields
	}
	return Object{"result": result, "params": load.Params, "fetchedAt": load.FetchedAt,
		"loadedAt": load.LoadedAt, "fetchProtected": load.FetchProtected}, nil
}

// Only the outgoing presentation is mutable here. Keep matching outside the
// history writer lock and recheck any title override edited during collection.
func (s *Server) projectCard(state Object, card Card) {
	rules := s.newsRules()
	if len(rules.entries) == 0 {
		return
	}
	id := text(state["cardId"])
	if rules.scopes["cardTitle"] {
		if current, ok := s.workspace.readCard(id); ok {
			card = current
		}
	}
	f := rules.filter(card.FeedID, id, blockCardTitle(card, object(state["metadata"])))
	f.project(object(state["content"]))
}

// Resolve automatic card titles from the same summaries used by the Board.
// No item reads or Source executions are needed for other rule scopes.
func (s *Server) cardFilters(ctx context.Context, cards []scopedCard, rules newsRules) (map[string]*itemFilter, error) {
	if len(rules.entries) == 0 || len(cards) == 0 {
		return nil, nil
	}
	var ids []string
	if rules.scopes["cardTitle"] {
		for _, card := range cards {
			if protocol.DisplayTitle(object(card.Card.Patch["metadata"])["title"]) == "" {
				ids = append(ids, card.ID)
			}
		}
	}
	metadata := map[string]Object{}
	if len(ids) > 0 {
		summaries, err := s.cardSummaries(ctx, ids)
		if err != nil {
			return nil, err
		}
		for _, v := range array(summaries) {
			summary := object(v)
			metadata[text(summary["cardId"])] = object(summary["metadata"])
		}
	}
	filters := map[string]*itemFilter{}
	for _, card := range cards {
		// A known card with no matching rule overrides stale envelope metadata.
		filters[card.ID] = rules.filter(card.Card.FeedID, card.ID, blockCardTitle(card.Card, metadata[card.ID]))
	}
	return filters, nil
}

// A dataset may back several cards. An unscoped history read must retain items
// visible through any of its owners. Search checks each individual owner instead.
func (s *Server) historyBlocker(ctx context.Context, dataset *Dataset, rules newsRules) (func(Object) bool, error) {
	base := rules.filter(dataset.FeedID, "", "")
	var fallback func(Object) bool
	if base != nil {
		fallback = base.blocks
	}
	if !rules.scopes["liveCard"] && !rules.scopes["cardTitle"] {
		return fallback, nil
	}
	cards, err := scopedCards(s.workspace.readData(), nil, nil)
	if err != nil {
		return nil, err
	}
	cards = slices.DeleteFunc(cards, func(card scopedCard) bool {
		return card.Card.FeedID != dataset.FeedID || card.Card.HistoryScopeID != dataset.HistoryScopeID
	})
	if len(cards) == 0 {
		return fallback, nil
	}
	keys, err := logicalKeys(ctx, s.database.history, nil, cards)
	if err != nil {
		return nil, err
	}
	key := requestKey(dataset.HistoryScopeID, dataset.FeedID, dataset.Params)
	var owners []scopedCard
	for i, card := range cards {
		if keys[i] == key {
			owners = append(owners, card)
		}
	}
	if len(owners) == 0 {
		return fallback, nil
	}
	filters, err := s.cardFilters(ctx, owners, rules)
	if err != nil {
		return nil, err
	}
	for _, f := range filters {
		if f == nil {
			return nil, nil
		}
		if len(filters) == 1 {
			return f.blocks, nil
		}
	}
	return func(item Object) bool {
		for _, f := range filters {
			if !f.blocks(item) {
				return false
			}
		}
		return true
	}, nil
}
