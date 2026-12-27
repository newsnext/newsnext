package app

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"unicode/utf8"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	"newsnext/server/protocol"
)

type blockRule = protocol.BlockRule

type settingsBoard struct {
	Name string `json:"name"`
	Now  struct {
		LiveCards []string `json:"liveCards"`
	} `json:"nowLayer"`
}

type settingsCardMetadata struct {
	Title []any `json:"title"`
}

type settingsLiveCard struct {
	FeedID string `json:"feedId"`
	Source struct {
		Title string `json:"title"`
	} `json:"source"`
	Metadata settingsCardMetadata `json:"metadata"`
	Patch    struct {
		Metadata settingsCardMetadata `json:"metadata"`
	} `json:"patch"`
}

// Read only automatic titles, without loading items or executing Sources.
func (settings *nativeSettings) blockCardTitles(requested *ui.Signal[bool]) *ui.Async[map[string]string] {
	type request struct {
		rpc nativeRPC
		ids []string
	}
	return ui.NewAsyncFunc(func() request {
		state := settings.app.settingsSnapshot.Get()
		req := request{rpc: settings.rpc.Get()}
		if !requested.Get() && !slices.ContainsFunc(state.Settings.General.BlockRules, func(rule blockRule) bool { return rule.Scope == "liveCard" }) {
			return req
		}
		for _, boardID := range state.Data.BoardOrder {
			for _, id := range state.Data.Boards[boardID].Now.LiveCards {
				if protocol.DisplayTitle(state.Data.LiveCards[id].Patch.Metadata.Title) == "" {
					req.ids = append(req.ids, id)
				}
			}
		}
		return req
	}, func(ctx context.Context, req request) (map[string]string, error) {
		if req.rpc.backend == "" || len(req.ids) == 0 {
			return nil, nil
		}
		var result []struct {
			ID       string               `json:"cardId"`
			Metadata settingsCardMetadata `json:"metadata"`
		}
		params := settingsObject{"name": "liveCard.readSummaries", "input": settingsObject{"cardIds": req.ids}}
		if err := req.rpc.call(ctx, "app.action", params, &result); err != nil {
			// Saved names and Board positions still identify cards when offline.
			return nil, nil
		}
		titles := make(map[string]string, len(result))
		for _, card := range result {
			titles[card.ID] = protocol.DisplayTitle(card.Metadata.Title)
		}
		return titles, nil
	}, func(a, b request) bool { return a.rpc == b.rpc && slices.Equal(a.ids, b.ids) })
}

func blockTargets(state settingsSnapshot, titles map[string]string) map[string][]settingsChoice {
	targets := map[string][]settingsChoice{}
	sources, feeds := map[string]bool{}, map[string]bool{}
	for _, boardID := range state.Data.BoardOrder {
		board := state.Data.Boards[boardID]
		var cards []settingsChoice
		counts := map[string]int{}
		for _, id := range board.Now.LiveCards {
			card := state.Data.LiveCards[id]
			source, key, _ := strings.Cut(card.FeedID, ":")
			name := card.Source.Title
			if name == "" {
				name = source
			}
			if !sources[source] {
				targets["source"] = append(targets["source"], settingsChoice{source, name, false})
				sources[source] = true
			}
			if !feeds[card.FeedID] {
				targets["feed"] = append(targets["feed"], settingsChoice{card.FeedID, name + " · " + key, false})
				feeds[card.FeedID] = true
			}
			title := protocol.DisplayTitle(card.Patch.Metadata.Title)
			if title == "" {
				title = titles[id]
			}
			if title == "" {
				title = protocol.DisplayTitle(card.Metadata.Title)
			}
			if title == "" {
				title = name
			}
			counts[title]++
			cards = append(cards, settingsChoice{id, title, false})
		}
		for index, card := range cards {
			label := card.label + " · " + board.Name
			if counts[card.label] > 1 {
				label += fmt.Sprintf(" #%d", index+1)
			}
			targets["liveCard"] = append(targets["liveCard"], settingsChoice{card.value, label, false})
		}
	}
	return targets
}

var blockScopeIcons = map[string]*ui.SVG{
	"all":       settingsIcon(`<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c-5 5-5 13 0 18 5-5 5-13 0-18Z"/>`),
	"source":    settingsIcon(`<path d="m3 8 9-5 9 5-9 5-9-5Zm0 4 9 5 9-5M3 16l9 5 9-5"/>`),
	"feed":      settingsIcon(`<path d="M4 4a16 16 0 0 1 16 16M4 10a10 10 0 0 1 10 10"/><circle cx="5.5" cy="18.5" r="1.5"/>`),
	"liveCard":  settingsIcon(`<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M7 9h10M7 13h6"/>`),
	"cardTitle": settingsIcon(`<path d="M5 8V5h14v3M12 5v14M9 19h6"/>`),
}

type blockSettingsView struct {
	settings       *nativeSettings
	rules          func() []blockRule
	scopes, fields []settingsChoice
	targets        func() map[string][]settingsChoice
	requestTitles  *ui.Signal[bool]
}

func (settings *nativeSettings) blockingView() {
	state := settings.app.settingsSnapshot.Get
	rules := func() []blockRule { return state().Settings.General.BlockRules }
	requestTitles := ui.NewSignal(false)
	titles := settings.blockCardTitles(requestTitles)
	targets := ui.NewMemoFunc(func() map[string][]settingsChoice { return blockTargets(state(), titles.Get()) }, nil)
	view := blockSettingsView{
		settings: settings, rules: rules, targets: targets.Get, requestTitles: requestTitles,
		scopes: []settingsChoice{
			{"all", settingsText("blockGlobal"), false}, {"source", settingsText("blockSource"), false},
			{"feed", settingsText("blockFeed"), false}, {"liveCard", settingsText("blockCard"), false},
			{"cardTitle", settingsText("blockCardTitle"), false},
		},
		fields: []settingsChoice{
			{"title", settingsText("blockTitle"), false}, {"content", settingsText("blockContent"), false},
			{"info", settingsText("blockInfo"), false}, {"all", settingsText("blockAllText"), false},
		},
	}
	hasSaved := func() bool { return len(rules()) > 0 }
	adding := ui.NewSignal(!ui.Untrack(hasSaved))
	selected := ui.NewSignal(blockRule{})
	close := func() { selected.Set(blockRule{}) }
	ui.Watch(adding.Get, func(open, _ bool) {
		if open {
			close()
		}
	})
	ui.WatchFunc(rules, func(current, _ []blockRule) {
		if selected.Peek().Text != "" && !slices.Contains(current, selected.Peek()) {
			close()
		}
		if len(current) == 0 {
			adding.Set(true)
		}
	}, slices.Equal)
	ui.Show(hasSaved, func() {
		settingsGroup(func() {
			ui.For(rules, func(rule blockRule) blockRule { return rule }, func(rule blockRule) {
				expanded := func() bool { return selected.Get() == rule }
				button := settingsButtonRow().Label(settingsText("blockEdit") + " · " + rule.Text).Expanded(expanded).OnClick(func() {
					if selected.Peek() == rule {
						close()
						return
					}
					adding.Set(false)
					selected.Set(rule)
				})
				description := func() string {
					label := settingsOption(view.fields, rule.Field).label + " · " + settingsOption(view.scopes, rule.Scope).label
					if rule.Regex {
						label = settingsText("blockRegex") + " · " + label
					}
					if rule.TargetRegex {
						label += " · " + settingsText("blockRegex")
					}
					if rule.Target != "" {
						label += " · " + settingsOption(targets.Get()[rule.Scope], rule.Target).label
					}
					return label
				}
				button.Description(description).Children(func() {
					ui.Icon(blockScopeIcons[rule.Scope]).Style(s.Width(settingsRowIconSize), s.Height(settingsRowIconSize), s.NoShrink(true), s.TextColor(settingsInk(settingsInkTextMuted)))
					settingsLabel(rule.Text).Style(s.MinWidth(0), s.Grow(1), s.SingleLine(true)).TooltipTruncated()
					ui.Text(description).Style(s.MinWidth(0), s.MaxWidth(240), s.FontSize(settingsTextSize(12)), s.SingleLine(true), s.TextColor(settingsInk(settingsInkTextMuted))).TooltipTruncated()
					settingsChevron(expanded)
				})
				ui.Show(expanded, func() { settingsDisclosurePanel(func() { view.editor(rule, close) }) })
			})
		})
		ui.Box().Style(s.Height(settingsRowInset))
	})
	settingsAddDisclosure(adding, hasSaved, func() string { return settingsText("blockAdd") }, func() string { return settingsText("blockHelp") }, nil, func() {
		settingsGroup(func() {
			ui.Column().Style(s.Width(s.Fill), s.Padding(settingsRowInset), s.Gap(uiInsetPanel)).Children(func() {
				view.editor(blockRule{}, func() { adding.Set(false) })
			})
		})
	})
}

func blockRegexButton(key string, enabled *ui.Signal[bool]) {
	c := ui.Current()
	label := settingsText(key)
	button := ui.Button(".*").Label(label).Role(ui.RoleSwitch).Checked(enabled.Get).FocusRing(false).
		Tooltip(label + " · " + settingsText("blockRegexHint")).
		OnClick(func() { enabled.Set(!enabled.Peek()) })
	settingsButtonSurface(button, false).Style(s.Width(32), s.Height(settingsControlHeight), s.NoShrink(true),
		s.Padding(0), s.Radius(settingsControlRadius), s.BorderWidth(0), s.FontSize(settingsTextSize(14)), s.FontWeight(600),
		s.Dynamic(func() s.Attr {
			theme := c.Theme()
			return s.Checked(s.Background(theme.Accent), s.TextColor(theme.AccentText))
		}))
}

func (view blockSettingsView) editor(original blockRule, close func()) {
	editing := original.Text != ""
	initial := original
	if !editing {
		initial = blockRule{Scope: "all", Field: "title"}
	}
	keyword, field := ui.NewSignal(initial.Text), ui.NewSignal(initial.Field)
	scope, target := ui.NewSignal(initial.Scope), ui.NewSignal(initial.Target)
	regex, targetRegex := ui.NewSignal(initial.Regex), ui.NewSignal(initial.TargetRegex)
	rules := view.rules
	draft := func() blockRule {
		r := blockRule{Text: keyword.Get(), Regex: regex.Get(), Field: field.Get(), Scope: scope.Get(), Target: target.Get(), TargetRegex: targetRegex.Get()}
		if !r.Regex {
			r.Text = strings.TrimSpace(r.Text)
		}
		if !r.TargetRegex {
			r.Target = strings.TrimSpace(r.Target)
		}
		return r
	}
	validation := ui.NewMemo(func() string {
		rule := draft()
		if utf8.RuneCountInString(rule.Text) > 256 || (rule.Scope == "cardTitle" && utf8.RuneCountInString(rule.Target) > 256) {
			return settingsText("blockTooLong")
		}
		if !editing && len(rules()) >= 500 {
			return settingsText("blockLimit")
		}
		if rule.Regex {
			if _, err := protocol.CompileBlockPattern(rule.Text); err != nil {
				return settingsText("blockInvalidRegex")
			}
		}
		if rule.TargetRegex {
			if _, err := protocol.CompileBlockPattern(rule.Target); err != nil {
				return settingsText("blockInvalidTargetRegex")
			}
		}
		key := rule.MatchKey()
		for _, other := range rules() {
			if other != original && other.MatchKey() == key {
				return settingsText("blockDuplicate")
			}
		}
		return ""
	}).Get
	disabled := func() bool {
		r := draft()
		return strings.TrimSpace(r.Text) == "" || r == original || (r.Scope != "all" && strings.TrimSpace(r.Target) == "") || validation() != ""
	}
	save := func() {
		if ui.Untrack(disabled) {
			return
		}
		rule := draft()
		if editing {
			next := slices.Clone(rules())
			index := slices.Index(next, original)
			if index < 0 {
				return
			}
			next[index] = rule
			view.settings.patch("general", "blockRules", next)
		} else {
			view.settings.patchThen("general", "blockRules", slices.Concat(rules(), []blockRule{rule}), close)
		}
	}
	ui.Watch(func() uint64 { return view.settings.app.settingsSnapshot.Get().Revision }, func(_, _ uint64) {
		if scope.Peek() == "liveCard" {
			if _, exists := view.settings.app.settingsSnapshot.Peek().Data.LiveCards[target.Peek()]; !exists {
				target.Set("")
			}
		}
	})
	row := func(key string, control func()) {
		ui.Row().Style(s.Width(s.Fill), s.Gap(uiInsetPanel)).Children(func() {
			settingsLabel(settingsText(key)).Style(s.Grow(1), s.SingleLine(true), s.MinWidth(0))
			control()
		})
	}
	patternRow := func(key, regexKey, toggleKey string, value *ui.Signal[string], enabled *ui.Signal[bool]) {
		label := func() string {
			if enabled.Get() {
				return settingsText(regexKey)
			}
			return settingsText(key)
		}
		ui.Row().Style(s.Width(s.Fill), s.Gap(uiInsetPanel)).Children(func() {
			settingsLabel(label).Style(s.NoShrink(true))
			input := settingsField(key, value).OnSubmit(save)
			input.Label(label).Style(s.Grow(1), s.MinWidth(0))
			if value == keyword {
				input.AutoFocus()
				if editing {
					input.SetTextSelection(0, utf8.RuneCountInString(original.Text))
				}
			}
			blockRegexButton(toggleKey, enabled)
		})
	}
	patternRow("blockText", "blockRegex", "blockTextRegex", keyword, regex)
	row("blockScope", func() {
		settingsPicker("blockScope", scope.Get, func() []settingsChoice { return view.scopes }, func(v string) {
			if v == "liveCard" {
				view.requestTitles.Set(true)
			}
			scope.Set(v)
			target.Set("")
			targetRegex.Set(false)
		})
	})
	ui.DynamicOn(scope.Get, func(kind string) {
		switch kind {
		case "all":
			return
		case "cardTitle":
			patternRow("blockContains", "blockTitleMatches", "blockTargetRegex", target, targetRegex)
		default:
			key := map[string]string{"source": "blockSource", "feed": "blockFeed", "liveCard": "blockCard"}[kind]
			row(key, func() {
				ui.Show(func() bool { return len(view.targets()[kind]) > 0 || target.Get() != "" }, func() {
					settingsPicker(key, target.Get, func() []settingsChoice {
						return append([]settingsChoice{{"", settingsText("blockChoose"), true}}, view.targets()[kind]...)
					}, target.Set)
				}, func() {
					settingsLabel(settingsText("blockNoCards")).Style(s.TextColor(settingsInk(settingsInkTextMuted)))
				})
			})
		}
	})
	row("blockField", func() {
		settingsPicker("blockField", field.Get, func() []settingsChoice { return view.fields }, field.Set)
	})
	ui.Show(func() bool { return validation() != "" }, func() {
		ui.Text(validation).Role(ui.RoleStatus).Style(s.Width(s.Fill), s.FontSize(settingsTextSize(12)), s.TextColor(s.Palette.Danger))
	})
	ui.Row().Style(s.Width(s.Fill), s.Gap(uiInsetPanel)).Children(func() {
		if editing {
			settingsConfirmAction("blockRemove", "blockConfirm", nil, func() {
				next := slices.DeleteFunc(slices.Clone(rules()), func(rule blockRule) bool { return rule == original })
				view.settings.patch("general", "blockRules", next)
			})
		}
		ui.Box().Style(s.Grow(1))
		settingsSecondary("cancel").OnClick(close)
		settingsAction(settingsText("blockSave")).Disabled(disabled).OnClick(save)
	})
}
