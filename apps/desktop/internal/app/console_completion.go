package app

import (
	"regexp"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

type consoleSuggestion struct {
	name, hint string
	group      bool
}
type consoleCompletion struct {
	start, end int
	items      []consoleSuggestion
}

var clientMember = regexp.MustCompile(`(?:^|[\s(=,;:{!\[?])client\.([a-zA-Z0-9_.]*)$`)

// Complete only the member at the caret. Never evaluate code for suggestions.
func consoleSuggestions(input string, caret int) *consoleCompletion {
	text := []rune(input)
	if caret < 0 || caret > len(text) {
		return nil
	}
	if caret < len(text) {
		next := text[caret]
		if unicode.IsLetter(next) || unicode.IsDigit(next) || strings.ContainsRune("._$(", next) {
			return nil
		}
	}
	prefix := string(text[:caret])
	match := clientMember.FindStringSubmatch(prefix)
	if match == nil {
		return nil
	}
	path := match[1]
	base := path[:strings.LastIndexByte(path, '.')+1]
	partial := path[len(base):]
	out := &consoleCompletion{start: caret - len(partial), end: caret}
	seen := map[string]bool{}
	for _, method := range consoleMethods {
		rest, ok := strings.CutPrefix(method.path, base)
		if !ok {
			continue
		}
		name, _, group := strings.Cut(rest, ".")
		if seen[name] || !strings.HasPrefix(strings.ToLower(name), strings.ToLower(partial)) {
			continue
		}
		seen[name] = true
		item := consoleSuggestion{name: name, group: group}
		if !group {
			item.hint = "(" + method.hint + ")"
		}
		out.items = append(out.items, item)
	}
	if len(out.items) == 0 {
		return nil
	}
	slices.SortFunc(out.items, func(a, b consoleSuggestion) int {
		if len(partial) > 0 {
			if a.name == partial && b.name != partial {
				return -1
			}
			if b.name == partial && a.name != partial {
				return 1
			}
		}
		return strings.Compare(a.name, b.name)
	})
	return out
}

type consoleSuggestBox struct {
	current  *ui.Signal[*consoleCompletion]
	selected *ui.Signal[int]
	field    *ui.TextAreaElement
}

func (box *consoleSuggestBox) choices() *consoleCompletion {
	choices := box.current.Peek()
	if choices != nil {
		start, end := box.field.TextSelection()
		if start != end || end != choices.end {
			box.current.Set(nil)
			return nil
		}
	}
	return choices
}

func (box *consoleSuggestBox) accept(i int) {
	choices := box.choices()
	if choices == nil || i >= len(choices.items) {
		return
	}
	item := choices.items[i]
	text := item.name + "()"
	if item.group {
		text = item.name + "."
	}
	box.current.Set(nil)
	box.field.ReplaceText(choices.start, choices.end, text)
	if !item.group && item.hint != "()" && item.hint != "(options?)" {
		pos := choices.start + utf8.RuneCountInString(text) - 1
		box.field.SetTextSelection(pos, pos)
	}
}

func (box *consoleSuggestBox) key(k ui.TextKey) bool {
	choices := box.choices()
	if choices == nil {
		return false
	}
	if k.Mods == 0 {
		i, n := box.selected.Peek(), len(choices.items)
		switch k.Key {
		case ui.KeyTab:
			box.accept(i)
			return true
		case ui.KeyEscape:
			box.current.Set(nil)
			return true
		case ui.KeyUp:
			box.selected.Set((i + n - 1) % n)
			return true
		case ui.KeyDown:
			box.selected.Set((i + 1) % n)
			return true
		case ui.KeyLeft, ui.KeyRight, ui.KeyHome, ui.KeyEnd:
			box.current.Set(nil)
		}
	}
	return false
}

func (box *consoleSuggestBox) view() {
	ctx := ui.Current()
	ui.DynamicOn(box.current.Get, func(choices *consoleCompletion) {
		if choices == nil {
			return
		}
		ui.Column().KeepFocus().Style(s.Width(s.Fill), s.Padding(uiInsetPopup), s.Radius(uiRadiusPopup), s.Background(settingsInk(settingsInkGroup))).Children(func() {
			ui.DynamicOn(box.selected.Get, func(selected int) {
				first := max(0, min(selected-1, len(choices.items)-3))
				for i := first; i < min(first+3, len(choices.items)); i++ {
					item := choices.items[i]
					ui.Row().Style(s.Width(s.Fill), s.Height(24), s.Padding(0, settingsControlInset), s.Gap(uiInsetPanel), s.Radius(uiRadiusPopup-uiInsetPopup), settingsHoverFill(), s.Background(func() s.Color {
						if i == selected {
							return ctx.Theme().Accent.Alpha(.12)
						}
						return s.Transparent
					})).OnClick(func() { box.accept(i) }).Children(func() {
						name := item.name
						if item.group {
							name += "."
						}
						ui.Text(name).Style(s.Font("monospace"), s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextPrimary)))
						ui.Text(item.hint).Style(s.Grow(1), s.MinWidth(0), s.SingleLine(true), s.Font("monospace"), s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextMuted))).Tooltip(item.hint)
						if i == selected {
							ui.Text("Tab").Style(s.FontSize(settingsTextSize(11)), s.TextColor(settingsInk(settingsInkTextMuted)))
						}
					})
				}
			})
		})
	})
}
