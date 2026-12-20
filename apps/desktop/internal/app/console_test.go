package app

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"
	"newsnext/desktop/internal/app/locales"
)

func TestConsoleView(t *testing.T) {
	c := newConsole(t.Context(), "")
	for range 501 {
		c.add("info", "log")
	}
	if lines := c.blocks.Get(); len(lines) != 500 || lines[0].id != 2 {
		t.Fatal("wrong history window")
	}
	tester := ui.NewTester(c.view, 480, 300)
	defer tester.Close()
	tester.Frame()
	c.add("result", "latest result")
	tester.Frame()
	if !tester.HasText("latest result") {
		t.Fatal("missing result")
	}
	c.add("input", "return 1")
	c.add("result", "1")
	c.add("input", "return 2")
	tester.Frame()
	for _, step := range []struct {
		key  ui.Key
		want string
	}{{ui.KeyUp, "return 2"}, {ui.KeyUp, "return 1"}, {ui.KeyDown, "return 2"}, {ui.KeyDown, ""}} {
		tester.Key(0, step.key)
		if c.input.Get() != step.want {
			t.Fatalf("history = %q, want %q", c.input.Get(), step.want)
		}
	}
	tester.Type("return 42")
	tester.Key(ui.Shift, ui.KeyEnter)
	if c.input.Get() != "return 42\n" {
		t.Fatalf("input = %q", c.input.Get())
	}
	if err := tester.Click(locales.ConsoleClear()); err != nil {
		t.Fatal(err)
	}
	if len(c.blocks.Get()) != 0 || c.input.Get() == "" {
		t.Fatal("clear should only clear output")
	}
}

func TestConsoleScript(t *testing.T) {
	for _, cmd := range []string{"eval return 42", `eval "return 42"`, "newsnext eval 'return 42'", " return 42 "} {
		if consoleScript(cmd) != consoleScript("return 42") {
			t.Errorf("unexpected script for %q", cmd)
		}
	}
}

func TestConsolePendingBlock(t *testing.T) {
	c := newConsole(t.Context(), "")
	id := c.add("input", "slow()")
	c.pending.Set(id)
	c.add("info", "old")
	c.selectOne(2)
	for range 500 {
		c.add("info", "log")
	}
	blocks := c.blocks.Peek()
	if len(blocks) != 500 || blocks[0].id != id || blocks[1].id != 4 || c.selected.Get() != 0 {
		t.Fatal("eviction must preserve the pending command and discard stale selection")
	}
	c.pending.Set(0)
	c.add("info", "next")
	if c.blocks.Peek()[0].id != 4 {
		t.Fatal("finished command stayed pinned")
	}
}

func TestConsoleSession(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("uses a shell fixture")
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	path := filepath.Join(t.TempDir(), "newsnext")
	err := os.WriteFile(path, []byte(`#!/bin/sh
case "$*" in
 "log --follow --json")
 echo '{"timestamp":"2026-01-01T00:00:00Z","level":"info","target":"newsnext::test","message":"ready"}'
 exec sleep 30 ;;
 "eval")
 grep -q 'return 42' || exit 1
 echo 'message'
 echo '{"result":42}' ;;
 *) exit 2 ;;
esac
`), 0700)
	if err != nil {
		t.Fatal(err)
	}
	events := make(chan func(), 4)
	previous := appMain
	appMain = func(fn func()) { events <- fn }
	defer func() { appMain = previous }()
	receive := func() {
		t.Helper()
		select {
		case f := <-events:
			f()
		case <-time.After(3 * time.Second):
			t.Fatal("no console output")
		}
	}
	c := newConsole(ctx, path)
	done := make(chan struct{})
	go func() { defer close(done); c.follow() }()
	receive()
	if !strings.HasSuffix(c.blocks.Get()[0].copyText(), "INFO  test  ready") {
		t.Fatal(c.blocks.Get())
	}
	tester := ui.NewTester(c.view, 820, 520)
	defer tester.Close()
	tester.Frame()
	tester.Type("return 42")
	tester.Key(0, ui.KeyEnter)
	if c.pending.Get() == 0 || c.input.Get() != "" {
		t.Fatal("submit failed")
	}
	c.add("info", "intervening log")
	receive()
	if lines := c.blocks.Get(); len(lines) != 3 || lines[1].copyText() != "› return 42\nmessage\n{\n  \"result\": 42\n}" || c.pending.Get() != 0 {
		t.Fatal(lines)
	}
	tester.Type("return 42")
	tester.Key(ui.Cmd, ui.KeyEnter)
	if c.pending.Get() != 0 || c.input.Get() != "return 42" || len(c.blocks.Get()) != 3 {
		t.Fatal("modified Enter should leave the command untouched")
	}
	c.level.Set("warn")
	tester.Frame()
	tester.Key(0, ui.KeyEnter)
	tester.Frame()
	if len(c.shown()) != 1 || c.shown()[0].kind != "input" {
		t.Fatal("filter hid active command")
	}
	receive()
	tester.Frame()
	if !tester.HasText("message") || c.level.Get() != "warn" {
		t.Fatal("filtered result missing", tester.Texts())
	}
	c.level.Set("all")
	tester.Frame()
	tester.Type("return 42")
	tester.Key(0, ui.KeyEnter)
	if err := tester.Click(locales.ConsoleClear()); err != nil {
		t.Fatal(err)
	}
	receive()
	if c.pending.Get() != 0 || len(c.blocks.Get()) != 0 {
		t.Fatal("cleared command reappeared")
	}
	cancel()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("log follower did not exit")
	}
	if len(events) != 0 {
		t.Fatal("unexpected output after cancellation")
	}
}

func TestConsoleBlocks(t *testing.T) {
	c := newConsole(t.Context(), "")
	first := c.add("info", `{"a":[{"n":9007199254740993}],"b":[]}`, consoleLogHeader{"15:32:10", "test"})
	c.add("info", "plain")
	rows := c.visibleRows()
	if len(rows) != 7 || rows[2].folded == nil || !rows[2].folded.Get() {
		t.Fatalf("unexpected rows %#v", rows)
	}
	tester := ui.NewTester(c.view, 820, 520)
	defer tester.Close()
	tester.Frame()
	tester.Key(ui.Cmd, ui.KeyUp)
	if c.selected.Get() != first {
		t.Fatal("previous block not selected")
	}
	tester.Key(ui.Cmd, ui.KeyDown)
	if c.selected.Get() != first+1 {
		t.Fatal("next block not selected")
	}
	if err := tester.Click(locales.ConsoleExpand()); err != nil {
		t.Fatal(err)
	}
	tester.Frame()
	if !tester.HasText(`"n": 9007199254740993`) {
		t.Fatal("missing expanded number")
	}
	rows[0].folded.Set(true)
	tester.Frame()
	if len(c.visibleRows()) != 2 {
		t.Fatal("root not collapsed")
	}
	if err := tester.Click(locales.ConsoleCopy()); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(tester.Clipboard(), `"n": 9007199254740993`) {
		t.Fatalf("copy lost folded value: %q", tester.Clipboard())
	}
}

func TestConsoleCompactLayout(t *testing.T) {
	c := newConsole(t.Context(), "")
	c.add("info", "ready", consoleLogHeader{"15:32:10", "test"})
	c.disconnected.Set(true)
	tester := ui.NewTester(c.view, 480, 300)
	defer tester.Close()
	for _, bar := range []ui.TitleBar{{Left: 78, ControlsLeft: 18, Bottom: 32, Height: 64}, {Left: 78, Height: 48}, {Right: 138, Height: 36}} {
		tester.SetTitleBar(bar)
		tester.Frame()
		title, ok := tester.Find(locales.ConsoleTitle())
		clear, found := tester.Find(locales.ConsoleClear())
		if bar.ControlsLeft > 0 && (clear.Center().Y != 25 || title.X != 96) {
			t.Fatalf("title and tools should align with inset controls: %+v %+v", title, clear)
		}
		if !ok || !found || title.X < bar.Left || clear.X+clear.W > 480-bar.Right {
			t.Fatalf("titlebar overlap: %+v %+v", title, clear)
		}
	}
	input, ok := tester.Find("eval")
	if !ok || input.H > 32 {
		t.Fatalf("expected single line prompt: %+v", input)
	}
	c.input.Set(strings.Repeat("await client.actions.board.list()\n", 10))
	tester.Frame()
	expanded, ok := tester.Find("eval")
	if !ok || expanded.H <= input.H || expanded.H > input.H*5+5 || !tester.HasText("ready") {
		t.Fatalf("expanded prompt: %+v", expanded)
	}
}

func TestConsoleTrayEntry(t *testing.T) {
	a := newDesktopApp()
	menu, _ := a.trayMenu()
	count := 0
	for _, entry := range menu.Items() {
		if entry.Label == locales.ConsoleTitle() {
			count++
			if entry.Disabled || entry.Click == nil || entry.Accelerator != "CmdOrCtrl+2" {
				t.Fatal("console should be directly available with the View shortcut")
			}
		}
	}
	if count != 1 || len(a.serverMenuItem().Submenu) != 1 {
		t.Fatal("expected a single top-level console entry")
	}
}

func TestConsoleJSONTokens(t *testing.T) {
	for _, test := range []struct{ line, key, value string }{
		{`"name": "AI",`, `"name": `, `"AI",`},
		{`"a\": b": 42,`, `"a\": b": `, `42,`},
		{`"item: 1"`, "", `"item: 1"`},
		{`true,`, "", `true,`},
	} {
		key, value := consoleJSONParts(test.line)
		if key != test.key || value != test.value {
			t.Fatalf("split %q into %q, %q", test.line, key, value)
		}
	}
	c := newConsole(t.Context(), "")
	c.add("input", `[1,2]`)
	if rows := c.visibleRows(); len(rows) != 1 || rows[0].json {
		t.Fatal("an array expression should stay a single command")
	}
}

func TestConsoleFilterAndHistory(t *testing.T) {
	c := newConsole(t.Context(), "")
	c.add("warn", "network unavailable", consoleLogHeader{"16:32:00", "feeds"})
	c.add("input", "client.actions.board.list()")
	blocks := c.blocks.Peek()
	blocks[1].output("result", `{"name":"Development","nested":[{"title":"Alert"}]}`)
	c.add("info", "ready", consoleLogHeader{"16:32:01", "startup"})
	tester := ui.NewTester(c.view, 820, 520)
	defer tester.Close()
	tester.Frame()
	if !tester.HasText("IN") || !tester.HasText("OUT") || !tester.HasText("eval") {
		t.Fatal(tester.Texts())
	}
	tester.Key(ui.Cmd, ui.KeyF)
	tester.Frame()
	tester.Type("ALERT")
	if !tester.HasText(`"title": "Alert"`) || len(c.shown()) != 1 || c.shown()[0].kind != "input" || !tester.HasText("client.actions.board.list()") {
		t.Fatalf("filter result %d, query %q input %q", len(c.shown()), c.query.Get(), c.input.Get())
	}
	if err := tester.Click(locales.ConsoleLevel()); err != nil {
		t.Fatal(err)
	}
	if err := tester.Click("Warn"); err != nil {
		t.Fatal(err)
	}
	if c.level.Get() != "warn" {
		t.Fatal(c.level.Get())
	}
	tester.Frame()
	if !tester.HasText(locales.ConsoleNoMatches()) {
		t.Fatal(tester.Texts())
	}
	c.query.Set("FEEDS")
	tester.Frame()
	if err := tester.Click(locales.ConsoleCopy()); err != nil || !strings.Contains(tester.Clipboard(), "network unavailable") {
		t.Fatalf("copy filtered block: %v %q", err, tester.Clipboard())
	}
	tester.Key(0, ui.KeyEscape)
	tester.Frame()
	if tester.HasText(`"title": "Alert"`) || c.filterOpen.Get() || len(c.shown()) != 3 {
		t.Fatal("close filter")
	}
	tester.Type("draft")
	tester.Key(0, ui.KeyUp)
	if c.input.Get() != "client.actions.board.list()" {
		t.Fatalf("recall from draft: %q", c.input.Get())
	}
	tester.Key(0, ui.KeyDown)
	if c.input.Get() != "draft" {
		t.Fatalf("restore draft: %q", c.input.Get())
	}
	if err := tester.Click(locales.ConsoleClear()); err != nil {
		t.Fatal(err)
	}
	if err := tester.Focus("eval"); err != nil {
		t.Fatal(err)
	}
	tester.Key(0, ui.KeyUp)
	if c.input.Get() != "client.actions.board.list()" {
		t.Fatalf("recall after clearing: %q", c.input.Get())
	}
	tester.Type(".length")
	if c.input.Get() != "client.actions.board.list().length" {
		t.Fatalf("editing history: %q", c.input.Get())
	}
	if issues := tester.Untracked(); len(issues) > 0 {
		t.Fatal(issues)
	}
	if writes := tester.OwnedWrites(); len(writes) > 0 {
		t.Fatal(writes)
	}
}

func TestConsoleHistoryAcrossWindows(t *testing.T) {
	var history consoleHistory
	for i := 1; i <= 101; i++ {
		history.record(strings.Repeat("x", i))
	}
	history.record(strings.Repeat("x", 101))
	if len(history.commands) != 100 || history.commands[0] != "xx" {
		t.Fatal("history limit or consecutive duplicate handling")
	}
	first := newConsole(t.Context(), "")
	first.history = &history
	first.add("input", "const name = '测试'\nreturn name")
	for range 501 {
		first.add("info", "log")
	}
	reopened := newConsole(t.Context(), "")
	reopened.history = &history
	tester := ui.NewTester(reopened.view, 480, 300)
	defer tester.Close()
	tester.Frame()
	tester.Key(0, ui.KeyUp)
	if reopened.input.Get() != "const name = '测试'\nreturn name" {
		t.Fatal("history lost on reopen")
	}
	tester.Key(0, ui.KeyDown)
	if reopened.input.Get() != "" {
		t.Fatal("draft was not restored")
	}
	tester.Type("first")
	tester.Key(ui.Shift, ui.KeyEnter)
	tester.Type("second")
	tester.Key(0, ui.KeyUp)
	if reopened.input.Get() != "first\nsecond" {
		t.Fatal("multiline draft replaced")
	}
}

func TestConsoleEnterDuringComposition(t *testing.T) {
	c := newConsole(t.Context(), "")
	tester := ui.NewTester(c.view, 480, 300)
	defer tester.Close()
	tester.Frame()
	tester.Type("return '")
	tester.Compose("zhong", 5)
	tester.Key(0, ui.KeyEnter)
	if c.pending.Get() != 0 || len(c.blocks.Get()) != 0 || c.input.Get() != "return '" {
		t.Fatal("composition Enter must not submit or insert a newline")
	}
	tester.Type("中")
	tester.Type("'")
	if c.input.Get() != "return '中'" {
		t.Fatalf("composition result: %q", c.input.Get())
	}
}

func TestConsoleCompletions(t *testing.T) {
	c := newConsole(t.Context(), "")
	v := ui.NewTester(c.view, 820, 520)
	defer v.Close()
	v.Frame()
	v.Type("await client.ac")
	if !v.HasText("actions.") {
		t.Fatal(v.Texts())
	}
	v.Key(0, ui.KeyTab)
	if c.input.Get() != "await client.actions." {
		t.Fatal(c.input.Get())
	}
	v.Type("boa")
	v.Key(0, ui.KeyTab)
	v.Type("lis")
	if !v.HasText("list") {
		t.Fatal(v.Texts())
	}
	v.Key(0, ui.KeyTab)
	if c.input.Get() != "await client.actions.board.list()" || c.pending.Get() != 0 {
		t.Fatal(c.input.Get())
	}
	v.Type("; client.history.sea")
	v.Key(0, ui.KeyTab)
	v.Type("{}")
	if !strings.HasSuffix(c.input.Get(), "client.history.search({})") {
		t.Fatal(c.input.Get())
	}
}

func TestConsoleOmitsUnavailableCompletions(t *testing.T) {
	for _, input := range []string{"client.fet", "client.fetch.", "ctx.", "ctx.client.", "ctx.fetch.", "client.localActions.", "client.plugins.execute", "client.plugins.actions", "client.actions.runDirectory"} {
		if got := consoleSuggestions(input, len(input)); got != nil {
			t.Fatalf("Unexpected suggestions for %s: %+v", input, got)
		}
	}
}

func TestConsoleJSONMenu(t *testing.T) {
	c := newConsole(t.Context(), "")
	c.add("input", "query()")
	b := c.blocks.Peek()
	b[0].output("result", `{"one":true}`)
	b[0].output("result", `{"data":[{"x":1},{"a.b":"hello","n":9007199254740993}],"end":false}`)
	rows := b[0].rows
	for _, r := range rows {
		if r.folded != nil {
			r.folded.Set(false)
		}
	}
	v := ui.NewTester(c.view, 820, 520)
	defer v.Close()
	v.Frame()
	for _, test := range []struct{ item, want string }{{locales.ConsoleCopyPath(), `$.data[1]["a.b"]`}, {locales.ConsoleCopyValue(), "hello"}, {locales.ConsoleCopyJSON(), `{"data":[{"x":1},{"a.b":"hello","n":9007199254740993}],"end":false}`}} {
		if err := v.RightClick(`"a.b": "hello",`); err != nil {
			t.Fatal(err, v.Texts())
		}
		if err := v.ChooseMenuItem(test.item); err != nil {
			t.Fatal(err, v.Menu())
		}
		got := v.Clipboard()
		if test.item == locales.ConsoleCopyJSON() {
			got = strings.Join(strings.Fields(got), "")
		}
		if got != test.want {
			t.Fatalf("%s: %q", test.item, got)
		}
	}
}

func TestConsoleFilterScroll(t *testing.T) {
	c := newConsole(t.Context(), "")
	c.add("input", "query()")
	b := c.blocks.Peek()
	b[0].output("result", `[{"title":"match-me"},`+strings.Repeat(`{"title":"another"},`, 80)+`{}]`)
	v := ui.NewTester(c.view, 480, 300)
	defer v.Close()
	v.Frame()
	v.Key(ui.Cmd, ui.KeyF)
	v.Frame()
	v.Type("match-me")
	v.Frame()
	v.Frame()
	if !v.HasText(`"title": "match-me"`) {
		t.Fatal(v.Texts())
	}
}

func TestConsoleCompletionNavigation(t *testing.T) {
	c := newConsole(t.Context(), "")
	v := ui.NewTester(c.view, 480, 300)
	defer v.Close()
	v.Frame()
	v.Type("client.")
	v.Key(0, ui.KeyDown)
	v.Key(0, ui.KeyTab)
	if c.input.Get() != "client.cache." {
		t.Fatalf("arrow selection: %q", c.input.Get())
	}
	if err := v.Click("getMany"); err != nil {
		t.Fatal(err, v.Texts())
	}
	if c.input.Get() != "client.cache.getMany()" {
		t.Fatalf("click selection: %q", c.input.Get())
	}
	v.Type("client.")
	v.Key(0, ui.KeyEscape)
	if v.HasText("actions.") || c.pending.Get() != 0 {
		t.Fatal("escape did not dismiss suggestions")
	}
	if issues := v.Untracked(); len(issues) > 0 {
		t.Fatal(issues)
	}
	if writes := v.OwnedWrites(); len(writes) > 0 {
		t.Fatal(writes)
	}
}

func TestConsoleJSONContainers(t *testing.T) {
	b := consoleBlock{kind: "input"}
	b.output("result", `{"a":[[1,2],{"k":[true,null]}],"n":2}`)
	for i, r := range b.rows {
		if r.text == `"k": [` {
			if got := consoleJSONPath(b.rows, i); got != "$.a[1].k" {
				t.Fatal(got)
			}
			if got := consoleJSONValue(b.rows, i, true); got != "[\n  true,\n  null\n]" {
				t.Fatal(got)
			}
			return
		}
	}
	t.Fatal("missing container")
}

func TestConsoleSubmitScroll(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("uses a shell fixture")
	}
	path := filepath.Join(t.TempDir(), "newsnext")
	script := "#!/bin/sh\ncat >/dev/null\necho '[" + strings.Repeat("1,", 60) + "987654321]'\n"
	if err := os.WriteFile(path, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	events := make(chan func(), 1)
	previous := appMain
	appMain = func(f func()) { events <- f }
	defer func() { appMain = previous }()
	for _, mode := range []string{"bottom", "scrolled", "read-during-eval"} {
		t.Run(mode, func(t *testing.T) {
			c := newConsole(t.Context(), path)
			for range 60 {
				c.add("info", "previous")
			}
			c.add("info", "old end")
			v := ui.NewTester(c.view, 480, 300)
			defer v.Close()
			v.Frame()
			top := func() { v.Scroll(ui.Point{X: 180, Y: 120}, 0, -4000); v.Frame() }
			if mode == "scrolled" {
				top()
				if v.HasExactText("old end") {
					t.Fatal("expected to be scrolled away from the bottom")
				}
			}
			v.Type("return items")
			v.Key(0, ui.KeyEnter)
			v.Frame()
			visible := func(text string) bool {
				r, ok := v.Find(text)
				prompt, _ := v.Find(locales.ConsoleRun())
				return ok && r.H > 0 && r.Y >= 48 && r.Y+r.H <= prompt.Y
			}
			if !visible("return items") {
				t.Error("command not visible")
			}
			if mode == "read-during-eval" {
				top()
			}
			select {
			case done := <-events:
				done()
			case <-time.After(3 * time.Second):
				t.Fatal("missing result")
			}
			v.Frame()
			v.Frame()
			if visible("987654321") != (mode != "read-during-eval") {
				t.Error("incorrect follow state after result")
			}
		})
	}
}

func TestConsoleSelection(t *testing.T) {
	c := newConsole(t.Context(), "")
	for _, line := range []string{"first", "中间", "third"} {
		c.add("info", line, consoleLogHeader{"12:00:00", "demo"})
	}
	c.add("result", `{"a":1,"b":2}`)
	v := ui.NewTester(c.view, 820, 520)
	defer v.Close()
	v.Frame()
	point := func(text string, x float32) ui.Point {
		r, ok := v.Find(text)
		if !ok {
			t.Fatalf("missing %q", text)
		}
		return ui.Point{X: r.X + x, Y: r.Center().Y}
	}
	check := func(want string) {
		t.Helper()
		v.SetClipboard("")
		v.Key(ui.Cmd, ui.KeyC)
		if got := v.Clipboard(); got != want {
			t.Fatalf("copied %q, want %q (selected %v, multi %v)", got, want, c.selected.Get(), c.multi.Keys())
		}
	}
	v.Drag(point("first", 0), point("third", 90))
	check("first\n12:00:00  INFO  demo  中间\n12:00:00  INFO  demo  third")
	v.SetClipboard("")
	if !v.Command("copy") || !strings.Contains(v.Clipboard(), "demo  中间\n") {
		t.Fatalf("edit copy = %q", v.Clipboard())
	}
	v.Drag(point("}", 70), point("{", 0))
	check("{\n  \"a\": 1,\n  \"b\": 2\n}")
	click := func(text string, mods ui.Modifiers) {
		p := point(text, 8)
		v.Press(p, mods)
		v.Release(p)
	}
	b := c.shown()
	click("third", 0)
	click("first", ui.Cmd)
	check(b[0].copyText() + "\n" + b[2].copyText())
	v.SetClipboard("")
	if err := v.Click(locales.ConsoleCopy()); err != nil || v.Clipboard() != b[0].copyText()+"\n"+b[2].copyText() {
		t.Fatalf("toolbar copy = %q, %v", v.Clipboard(), err)
	}
	click("third", ui.Shift)
	check(b[0].copyText() + "\n" + b[1].copyText() + "\n" + b[2].copyText())
	click("中间", ui.Cmd)
	check(b[0].copyText() + "\n" + b[2].copyText())
	click("中间", 0)
	check(b[1].copyText())
	v.Key(ui.Cmd, ui.KeyA)
	check(b[0].copyText() + "\n" + b[1].copyText() + "\n" + b[2].copyText() + "\n" + b[3].copyText())
}

func TestConsoleSelectionScroll(t *testing.T) {
	c := newConsole(t.Context(), "")
	for i := range 80 {
		c.add("info", strconv.Itoa(i)+"-line", consoleLogHeader{"12:00:00", "test"})
	}
	v := ui.NewTester(c.view, 620, 320)
	defer v.Close()
	v.Frame()
	last, ok := v.Find("79-line")
	if !ok {
		t.Fatal("missing last")
	}
	from := ui.Point{X: last.X + 90, Y: last.Center().Y}
	v.Press(from, 0)
	to := ui.Point{X: last.X, Y: 84}
	v.MoveTo(to)
	for range 12 {
		v.Scroll(to, 0, -96)
		v.MoveTo(to)
		v.Frame()
	}
	v.Release(to)
	v.Key(ui.Cmd, ui.KeyC)
	got := v.Clipboard()
	if !strings.HasSuffix(got, "79-line") || strings.Count(got, "-line") < 40 {
		t.Fatalf("short selection %q", got)
	}
	v.Key(ui.Cmd, ui.KeyA)
	v.Key(ui.Cmd, ui.KeyC)
	if strings.Count(v.Clipboard(), "-line") != 80 {
		t.Fatal("select all missed virtual rows")
	}
}
