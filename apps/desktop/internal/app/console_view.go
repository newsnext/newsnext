package app

import (
	"slices"
	"strings"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	"newsnext/desktop/internal/app/locales"
)

var (
	consoleFilter  = settingsIcon(`<path d="M3 6h18M6 12h12M10 18h4"/>`)
	consoleDismiss = settingsIcon(`<path d="m6 6 12 12M18 6 6 18"/>`)
	consoleUp      = settingsIcon(`<path d="m6 15 6-6 6 6"/>`)
	consoleDown    = settingsIcon(`<path d="m6 9 6 6 6-6"/>`)
	consoleRight   = settingsIcon(`<path d="m9 6 6 6-6 6"/>`)
	consoleCopy    = settingsIcon(`<rect x="8" y="8" width="12" height="13" rx="3"/><path d="M15 5a2 2 0 0 0-2-2H6a3 3 0 0 0-3 3v8a2 2 0 0 0 2 2"/>`)
	consoleClear   = settingsIcon(`<path d="M3 6h18M9 6V3h6v3m4 0-1 13q0 2-2 2H8q-2 0-2-2L5 6m5 4v7m4-7v7"/>`)
	consoleSend    = settingsIcon(`<path d="M12 19V5m-6 6 6-6 6 6"/>`)
)

func consoleTool(icon *ui.SVG, label string, action func()) ui.Element {
	b := ui.ButtonBase().Style(s.Width(28), s.Height(28), s.Radius(14), s.Padding(0)).Label(label).Tooltip(label).OnClick(action).FocusRing(false)
	settingsButtonSurface(b, false).Children(func() { ui.Icon(icon).Style(s.Width(16), s.Height(16)) })
	return b
}

func (c *nativeConsole) header(move func(int), toggleFilter func()) {
	ctx := ui.Current()
	bar := ctx.TitleBar()
	ui.Row().Style(s.Width(s.Fill), s.Height(func() float32 {
		b := bar.Get()
		// On macOS the inset title bar extends below the traffic lights.
		if b.ControlsLeft > 0 && b.Bottom > 0 && b.Bottom < b.Height {
			return max(40, b.Bottom+b.ControlsLeft)
		}
		return max(48, b.Height)
	}), s.NoShrink(true), s.Gap(uiSpacing),
		s.PaddingLeft(func() float32 {
			b := bar.Get()
			return max(settingsPageInset, b.Left+max(settingsRowInset, b.ControlsLeft))
		}), s.PaddingRight(func() float32 { return max(settingsPageInset, bar.Get().Right+uiInsetPanel) })).DragWindow().Children(func() {
		ui.Text(locales.ConsoleTitle).Style(s.FontSize(settingsTextSize(15)), s.FontWeight(600), s.TextColor(settingsInk(settingsInkTextPrimary)))
		ui.Spacer()
		ui.Show(c.disconnected.Get, func() {
			consoleTool(settingsResetIcon, locales.ConsoleReconnect(), func() { c.disconnected.Set(false); go c.follow() })
		})
		consoleTool(consoleFilter, locales.ConsoleFilter(), toggleFilter)
		consoleTool(consoleUp, locales.ConsolePrevious(), func() { move(-1) }).Disabled(func() bool { return c.selectedIndex() <= 0 })
		consoleTool(consoleDown, locales.ConsoleNext(), func() { move(1) }).Disabled(func() bool { return c.selectedIndex() >= len(c.shown())-1 })
		ui.Box().Style(s.Width(1), s.Height(14), s.Background(settingsInk(settingsInkEdge)))
		consoleTool(consoleCopy, locales.ConsoleCopy(), func() {
			ctx.WriteClipboard(c.copyBlocks())
		}).Disabled(func() bool { return c.selectedIndex() < 0 })
		consoleTool(consoleClear, locales.ConsoleClear(), func() { c.reveal.Set(0); c.selectOne(0); c.blocks.Set(nil) })
	})
}

func (c *nativeConsole) view() {
	ctx := ui.Current()
	type appearance struct {
		icon, font string
		size       int
	}
	ui.Watch(func() appearance {
		if c.snapshot == nil {
			return appearance{}
		}
		a := c.snapshot.Get().Settings.Appearance
		return appearance{a.AppIconColor, a.FontFamily, a.FontSize}
	}, func(a, _ appearance) {
		if appIcon(a.icon) == nil {
			a.icon = "red"
		}
		ctx.SetThemes(settingsTheme(false, a.icon, a.font, a.size), settingsTheme(true, a.icon, a.font, a.size))
	})
	c.shown = ui.NewMemoFunc(c.filteredBlocks, nil).Get
	rows := ui.NewMemoFunc(c.visibleRows, nil)
	var list *ui.ListElement[consoleRow, consoleKey]
	move := func(delta int) {
		blocks := c.shown()
		i := c.selectedIndex() + delta
		if i < 0 || i >= len(blocks) {
			return
		}
		key := consoleKey{blocks[i].id, 0}
		c.selectOne(key.block)
		list.ScrollTo(slices.IndexFunc(rows.Get(), func(r consoleRow) bool { return r.key == key }), s.Start)
	}
	ui.Column().Style(s.Width(s.Fill), s.Height(s.Fill), s.Background(func() s.Color { return ctx.Theme().Background })).Children(func() {
		var prompt *ui.TextAreaElement
		var search *ui.TextInputElement
		closeFilter := func() {
			c.query.Set("")
			c.level.Set("all")
			c.filterOpen.Set(false)
			prompt.Focus()
		}
		ui.Shortcut(ui.Cmd, ui.KeyF, func() {
			if c.filterOpen.Get() {
				search.Focus()
			} else {
				c.filterOpen.Set(true)
			}
		})
		c.header(move, func() {
			if c.filterOpen.Get() {
				closeFilter()
			} else {
				c.filterOpen.Set(true)
			}
		})
		ui.Show(c.filterOpen.Get, func() {
			ui.Shortcut(0, ui.KeyEscape, closeFilter)
			search = c.filters(closeFilter)
		})
		ui.Show(func() bool { return c.filterOpen.Get() && len(c.shown()) == 0 }, func() {
			ui.Text(locales.ConsoleNoMatches).Style(s.Padding(uiInsetPanel, settingsPageInset), s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextMuted)))
		})
		bodies := make(consoleBodies)
		list = ui.List(rows.Get, func(r consoleRow) consoleKey { return r.key }, func(r consoleRow, row ui.ListRow) { c.renderRow(r, row, bodies) }).
			EstimatedRowHeight(18+2*uiSpacing).RowStyle(s.Padding(0)).FollowEnd().
			Style(s.Width(s.Fill), s.Grow(1), s.MinHeight(0))
		c.bindSelection(list, bodies, move)
		ui.Watch(func() [2]string { return [2]string{c.query.Get(), c.level.Get()} }, func(filter, previous [2]string) {
			if filter == previous {
				return
			}
			c.selectOne(0)
			c.reveal.Set(0)
			if strings.TrimSpace(filter[0]) == "" {
				return
			}
			// Wait for the virtual list to receive the matching rows.
			ctx.Post(func() {
				if c.ctx.Err() != nil || c.query.Peek() != filter[0] || c.level.Peek() != filter[1] || c.reveal.Peek() != 0 {
					return
				}
				visible := rows.Get()
				if index := slices.IndexFunc(visible, func(r consoleRow) bool { return r.match != nil }); index >= 0 {
					c.selectOne(visible[index].key.block)
					list.ScrollTo(index, s.Center)
				}
			})
		})
		list.DrawOver(func(p *ui.Painter, r ui.Rect) {
			if !list.AtEnd() {
				bg := p.Theme().Background
				p.FillGradient(ui.Rect{X: r.X, Y: r.Y + r.H - 16, W: r.W - 10, H: 16}, ui.LinearGradient{From: bg.Alpha(0), To: bg, Angle: 180}, 0)
			}
		})
		prompt = c.prompt(move, func() {
			c.submit()
			prompt.Focus()
			// Scroll after the list receives the new command. Targeting the old last
			// row would leave FollowEnd paused when the asynchronous result arrives.
			ctx.Post(list.ScrollToEnd)
		})
	})
}

func (c *nativeConsole) filters(closeFilter func()) *ui.TextInputElement {
	var search *ui.TextInputElement
	ui.Row().Style(s.Width(s.Fill), s.Padding(0, settingsPageInset, uiInsetPanel), s.Gap(uiInsetPanel), s.NoShrink(true)).Children(func() {
		search = settingsField("consoleFilter", c.query).Placeholder(locales.ConsoleQuery).Search()
		search.Style(s.Grow(1), s.MinWidth(0)).AutoFocus()
		settingsPicker("consoleLevel", c.level.Get, func() []settingsChoice {
			return []settingsChoice{{"all", locales.ConsoleAll(), false}, {"eval", "Eval", false}, {"error", "Error", false}, {"warn", "Warn", false}, {"info", "Info", false}, {"debug", "Debug", false}, {"trace", "Trace", false}}
		}, c.level.Set)
		consoleTool(consoleDismiss, locales.ConsoleFilterClose(), closeFilter)
	})
	return search
}

func (c *nativeConsole) prompt(move func(int), submit func()) *ui.TextAreaElement {
	var field *ui.TextAreaElement
	box := consoleSuggestBox{current: ui.NewSignal[*consoleCompletion](nil), selected: ui.NewSignal(0)}
	ctx := ui.Current()
	shortcut := ui.ShortcutText(0, ui.KeyEnter)
	disabled := func() bool { return c.pending.Get() != 0 || strings.TrimSpace(c.input.Get()) == "" }
	ui.Column().Style(s.Width(s.Fill), s.NoShrink(true), s.Padding(uiInsetPanel, settingsPageInset, settingsPageInset), s.Gap(uiSpacing)).Children(func() {
		box.view()
		ui.Row().Style(s.Width(s.Fill), s.MinHeight(28+2*uiInsetPanel), s.Padding(uiInsetPanel), s.Gap(uiInsetPanel), s.Radius(14+uiInsetPanel), s.Background(settingsInk(settingsInkControl))).Children(func() {
			ui.Icon(consoleRight).Style(s.Width(16), s.Height(16), s.TextColor(settingsInk(settingsInkTextMuted)))
			field = ui.TextAreaBase(c.input).Lines(1, 5).OnTextKey(func(k ui.TextKey) bool {
				if box.key(k) {
					return true
				}
				if k.Key == ui.KeyEnter && k.Mods == 0 {
					if !disabled() {
						submit()
					}
					return true
				}
				if k.Mods == ui.Cmd && (k.Key == ui.KeyUp || k.Key == ui.KeyDown) {
					if k.Key == ui.KeyUp {
						move(-1)
					} else {
						move(1)
					}
					return true
				}
				return c.historyKey(k, field)
			}).Placeholder(locales.ConsolePrompt)
			box.field = field
			field.OnFocusLeave(func() { box.current.Set(nil) })
			ui.Watch(c.input.Get, func(text, _ string) {
				box.selected.Set(0)
				start, end := field.TextSelection()
				if c.recalled > 0 && c.history.commands[len(c.history.commands)-c.recalled] != text {
					c.recalled = 0
				}
				if start != end || c.recalled > 0 || !field.Focused() {
					box.current.Set(nil)
					return
				}
				box.current.Set(consoleSuggestions(text, end))
			})
			field.Style(s.Grow(1), s.MinWidth(0), s.MinHeight(0), s.Font("monospace"), s.FontSize(settingsTextSize(13)), s.TextColor(settingsInk(settingsInkTextPrimary)), s.PlaceholderColor(settingsInk(settingsInkTextFaint))).Label("eval").FocusRing(false).AutoFocus()
			ui.Text(func() string {
				if c.pending.Get() != 0 {
					return locales.ConsoleRunning()
				}
				return shortcut
			}).Style(s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextFaint)))
			ui.ButtonBase().Style(s.Width(28), s.Height(28), s.Radius(14), s.Padding(0), s.Background(func() s.Color {
				if disabled() {
					return settingsInkForTheme(ctx.Theme(), settingsInkHover)
				}
				return ctx.Theme().Accent
			})).Disabled(disabled).OnClick(submit).Label(locales.ConsoleRun()).Tooltip(locales.ConsoleRun()).Children(func() {
				ui.Icon(consoleSend).Style(s.Width(17), s.Height(17), s.TextColor(func() s.Color {
					if disabled() {
						return settingsInkForTheme(ctx.Theme(), settingsInkTextBody)
					}
					return ctx.Theme().AccentText
				}))
			})
		})
	})
	return field
}

func (c *nativeConsole) renderRow(r consoleRow, row ui.ListRow, bodies consoleBodies) {
	row.Element().ObserveInput(func(ev ui.InputEvent) {
		if ev.Kind == ui.InputPointerDown && ev.Button == 0 {
			c.chooseBlock(r.key.block, ev.Mods)
		}
	})
	ctx := ui.Current()
	ui.Row().Style(s.Width(s.Fill), s.Padding(uiSpacing, settingsPageInset), s.MinHeight(18+2*uiSpacing), s.Align(s.Start)).Draw(func(p *ui.Painter, rect ui.Rect) {
		if c.multi.Has(r.key.block) {
			p.Fill(rect, p.Theme().Accent.Alpha(.12), 0)
		}
		if i := c.selectedIndex(); i >= 0 && c.shown()[i].id == r.key.block {
			p.Fill(ui.Rect{X: rect.X + 10, Y: rect.Y, W: 2, H: rect.H}, p.Theme().Accent.Mix(p.Theme().Text, .4).Alpha(.44), 0)
		}
	}).Children(func() {
		if r.header != nil {
			ui.Row().Style(s.Width(settingsTextSize(174)), s.MinHeight(18), s.NoShrink(true)).Children(func() { consoleLogHeaderView(r) })
		} else {
			ui.Box().Style(s.Width(settingsTextSize(174)), s.NoShrink(true))
		}
		code := s.Of(s.Font("monospace"), s.FontSize(settingsTextSize(13)), s.Grow(1), s.MinWidth(0))
		if r.depth > 0 {
			ui.Box().Style(s.Width(float32(min(r.depth, 8)*16)), s.NoShrink(true))
		}
		if r.folded != nil {
			b := ui.ButtonBase().Style(s.Width(18), s.Height(18), s.Padding(0), s.Radius(9)).FocusRing(false).Label(func() string {
				if r.collapsed() {
					return locales.ConsoleExpand()
				}
				return locales.ConsoleCollapse()
			}).Disabled(r.reveal).OnClick(func() { c.selectOne(r.key.block); r.folded.Set(!r.collapsed()) })
			settingsButtonSurface(b, false).Children(func() {
				ui.Icon(func() *ui.SVG {
					if r.collapsed() {
						return consoleRight
					}
					return consoleDown
				}).Style(s.Width(14), s.Height(14))
			})
		} else {
			ui.Box().Style(s.Width(18), s.NoShrink(true))
		}
		var body ui.Element
		if r.json {
			body = ui.Spans(func() []ui.Span { return r.jsonSpans(ctx.Theme()) }).Style(code).ContextMenu(func(m *ui.Menu) { c.jsonMenu(ctx, m, r) })
		} else if r.kind == "input" || r.kind == "result" || r.kind == "error" {
			body = r.highlight(r.text).Style(code, s.TextColor(func() s.Color {
				if r.kind == "error" {
					return ctx.Theme().Danger
				}
				return settingsInkForTheme(ctx.Theme(), settingsInkTextBody)
			}))
		} else {
			body = r.highlight(r.text).Style(s.Grow(1), s.MinWidth(0), s.FontSize(settingsTextSize(13)), s.TextColor(settingsInk(settingsInkTextBody)))
		}
		id := body.ID()
		bodies[id] = consoleBody{row, r.depth}
		ui.OnCleanup(func() { delete(bodies, id) })
	})
}

func consoleLogHeaderView(r consoleRow) {
	ctx := ui.Current()
	r.highlight(r.header.stamp).Style(s.Font("monospace"), s.FontSize(settingsTextSize(11)), s.Width(settingsTextSize(68)), s.TextColor(settingsInk(settingsInkTextMuted)))
	r.highlight(r.label()).Style(s.FontSize(settingsTextSize(10)), s.FontWeight(600), s.Width(settingsTextSize(42)), s.TextColor(func() s.Color {
		t := ctx.Theme()
		switch r.kind {
		case "input", "result":
			return t.Accent.Mix(t.Text, .3)
		case "warn":
			return t.Warning
		case "error":
			return t.Danger
		}
		return settingsInkForTheme(t, settingsInkTextMuted)
	}))
	r.highlight(r.header.target).Tooltip(r.header.target).Style(s.Grow(1), s.MinWidth(0), s.SingleLine(true), s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextSecondary)))
}

// Split keys only after the closing quote, skipping escaped quotes in the key.
func consoleJSONParts(line string) (string, string) {
	if strings.HasPrefix(line, `"`) {
		for i := 1; i < len(line); i++ {
			switch line[i] {
			case '\\':
				i++
			case '"':
				if strings.HasPrefix(line[i+1:], ": ") {
					return line[:i+3], line[i+3:]
				}
				return "", line
			}
		}
	}
	return "", line
}

func (r consoleRow) jsonSpans(t *ui.Theme) []ui.Span {
	if r.match != nil {
		text := r.text
		if r.collapsed() {
			text += " … " + r.closing
		}
		return r.markedSpans(text, t)
	}
	key, value := consoleJSONParts(r.text)
	muted := settingsInkForTheme(t, settingsInkTextMuted)
	body := settingsInkForTheme(t, settingsInkTextBody)
	spans := make([]ui.Span, 0, 3)
	add := func(text string, color s.Color) {
		if text != "" {
			spans = append(spans, ui.Span{Text: text, Style: s.TextColor(color)})
		}
	}
	add(key, body)
	if r.collapsed() {
		value += " … " + r.closing
	}
	literal := strings.TrimSuffix(value, ",")
	ink := muted
	if literal != "" {
		switch literal[0] {
		case '"':
			ink = t.Text.Mix(t.Success, .42)
		case '-', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9':
			ink = t.Text.Mix(s.Hex("#5795ed"), .65)
		case 't', 'f', 'n':
			ink = t.Text.Mix(t.Accent, .52)
		}
	}
	add(literal, ink)
	add(value[len(literal):], muted)
	return spans
}

func (r consoleRow) highlight(text string) ui.Element {
	if r.match == nil {
		return ui.Text(text)
	}
	ctx := ui.Current()
	return ui.Spans(func() []ui.Span { return r.markedSpans(text, ctx.Theme()) })
}

func (r consoleRow) markedSpans(text string, t *ui.Theme) []ui.Span {
	var spans []ui.Span
	pos := 0
	for _, hit := range r.match.FindAllStringIndex(text, -1) {
		if hit[0] > pos {
			spans = append(spans, ui.Span{Text: text[pos:hit[0]]})
		}
		spans = append(spans, ui.Span{Text: text[hit[0]:hit[1]], Style: s.Background(t.Accent.Alpha(.28))})
		pos = hit[1]
	}
	if pos < len(text) {
		spans = append(spans, ui.Span{Text: text[pos:]})
	}
	return spans
}
