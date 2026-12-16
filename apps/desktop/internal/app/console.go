package app

import (
	"bytes"
	"context"
	"io"
	"math"
	"os/exec"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/MoeForge/moego/json"
	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
	"newsnext/desktop/internal/app/locales"
)

type nativeConsole struct {
	snapshot     *ui.Store[settingsSnapshot]
	ctx          context.Context
	binary       string
	blocks       *ui.Store[[]consoleBlock]
	selected     *ui.Signal[int]
	multi        *ui.Set[int]
	anchor       int
	next         int
	reveal       *ui.Signal[int]
	history      *consoleHistory
	recalled     int
	draft        string
	filterOpen   *ui.Signal[bool]
	query, level *ui.Signal[string]
	shown        func() []consoleBlock
	input        *ui.Signal[string]
	pending      *ui.Signal[int]
	disconnected *ui.Signal[bool]
}

func newConsole(ctx context.Context, binary string) *nativeConsole {
	c := &nativeConsole{
		ctx: ctx, binary: binary, history: &consoleHistory{},
		blocks: ui.NewStore([]consoleBlock{}), selected: ui.NewSignal(0), multi: ui.NewSet[int](),
		filterOpen: ui.NewSignal(false), query: ui.NewSignal(""), level: ui.NewSignal("all"),
		reveal: ui.NewSignal(0), input: ui.NewSignal(""),
		pending: ui.NewSignal(0), disconnected: ui.NewSignal(false),
	}
	c.shown = c.filteredBlocks
	return c
}

func (a *desktopApp) showConsole() {
	if a.quitting {
		return
	}
	if w := a.consoleWindow; w != nil {
		showNativeWindow(w)
		return
	}
	ctx, cancel := context.WithCancel(a.ctx)
	c := newConsole(ctx, bundledCLI(a.resources))
	c.snapshot = a.settingsSnapshot
	c.history = &a.consoleHistory
	mygo.App.Dock.Show()
	w := mygo.NewWindow(mygo.WindowOptions{
		Title: locales.ConsoleTitle(), Width: 820, Height: 520, MinWidth: 480, MinHeight: 300,
		TitleBarStyle: nativeTitleBar(), UseContentSize: true, BackgroundColor: "light-dark(#f5f7f8, #14171b)",
		StateKey: "console", Hidden: true, Content: ui.View(c.view),
	})
	a.consoleWindow = w
	w.OnClosed(func() {
		cancel()
		a.consoleWindow = nil
		a.syncDock()
	})
	w.OnReadyToShow(func() {
		if ctx.Err() == nil {
			showNativeWindow(w)
		}
	})
	go c.follow()
}

func (c *nativeConsole) add(kind, text string, header ...consoleLogHeader) int {
	c.next++
	b := consoleBlock{id: c.next, kind: kind}
	if kind == "input" {
		c.history.record(text)
	}
	b.output(kind, text, header...)
	blocks := c.blocks.Peek()
	if len(blocks) >= 500 {
		// Keep the running command in place until its output arrives.
		oldest := 0
		if blocks[0].id == c.pending.Peek() {
			oldest++
		}
		id := blocks[oldest].id
		c.multi.Delete(id)
		if c.anchor == id {
			c.anchor = 0
		}
		if c.selected.Peek() == id {
			c.selected.Set(0)
		}
		blocks = slices.Concat(blocks[:oldest], blocks[oldest+1:], []consoleBlock{b})
	} else {
		blocks = slices.Concat(blocks, []consoleBlock{b})
	}
	c.blocks.Set(blocks)
	return b.id
}

func (c *nativeConsole) command(args ...string) *exec.Cmd {
	cmd := exec.CommandContext(c.ctx, c.binary, args...)
	configureCommandProcess(cmd)
	return cmd
}

func (c *nativeConsole) post(fn func()) {
	appMain(func() {
		if c.ctx.Err() == nil {
			fn()
		}
	})
}

func (c *nativeConsole) follow() {
	cmd := c.command("log", "--follow", "--json")
	var diagnostics bytes.Buffer
	cmd.Stderr = &diagnostics
	out, err := cmd.StdoutPipe()
	if err == nil {
		err = cmd.Start()
	}
	if err == nil {
		decoder := json.NewDecoder(out)
		for {
			var entry struct {
				Timestamp time.Time `json:"timestamp"`
				Level     string    `json:"level"`
				Target    string    `json:"target"`
				Message   string    `json:"message"`
			}
			err = decoder.Decode(&entry)
			if err != nil {
				break
			}
			line := consoleLogHeader{entry.Timestamp.Local().Format(time.TimeOnly), strings.TrimPrefix(entry.Target, "newsnext::")}
			c.post(func() { c.add(entry.Level, entry.Message, line) })
		}
		if err != io.EOF {
			_ = cmd.Process.Kill()
		}
		if waitErr := cmd.Wait(); err == io.EOF && waitErr != nil {
			err = waitErr
		}
	}
	if c.ctx.Err() != nil {
		return
	}
	message := strings.TrimSpace(diagnostics.String())
	if message == "" {
		message = err.Error()
	}
	c.post(func() { c.disconnected.Set(true); c.add("error", message) })
}

// Compile before invoking so an expression that throws is never run twice.
func consoleScript(input string) string {
	code := strings.TrimSpace(input)
	for _, prefix := range []string{"newsnext eval ", "eval "} {
		if script, ok := strings.CutPrefix(code, prefix); ok {
			script = strings.TrimSpace(script)
			if len(script) >= 2 && script[0] == '\'' && script[len(script)-1] == '\'' {
				script = script[1 : len(script)-1]
			} else if quoted, err := strconv.Unquote(script); err == nil && script[0] == '"' {
				script = quoted
			}
			code = script
			break
		}
	}
	source, _ := json.Marshal(code)
	return `const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor
const source = ` + string(source) + `
let run
try {
  run = new AsyncFunction("client", "'use strict'; return (\n" + source.replace(/;$/, "") + "\n)")
} catch {
  run = new AsyncFunction("client", "'use strict';\n" + source)
}
return await run(client)`
}

func (c *nativeConsole) submit() {
	input := strings.TrimSpace(c.input.Get())
	c.input.Set("")
	c.recalled = 0
	c.draft = ""
	id := c.add("input", input)
	c.pending.Set(id)
	c.reveal.Set(id)
	c.selectOne(id)
	go func() {
		cmd := c.command("eval")
		cmd.Stdin = strings.NewReader(consoleScript(input))
		var stdout, stderr bytes.Buffer
		cmd.Stdout = &stdout
		cmd.Stderr = &stderr
		err := cmd.Run()
		c.post(func() {
			c.pending.Set(0)
			blocks := c.blocks.Peek()
			i := blockIndex(blocks, id)
			if i < 0 {
				return // Output was cleared while the command was running.
			}
			blocks = slices.Clone(blocks)
			b := &blocks[i]
			b.rows = slices.Clone(b.rows)
			if stdout.Len() > 0 {
				// Compact CLI results occupy one line, even after console.log output.
				for line := range strings.SplitSeq(strings.TrimSuffix(stdout.String(), "\n"), "\n") {
					b.output("result", line)
				}
			}
			if stderr.Len() > 0 {
				b.output("error", strings.TrimSuffix(stderr.String(), "\n"))
			} else if err != nil {
				b.output("error", err.Error())
			} else if stdout.Len() == 0 {
				b.output("result", "undefined")
			}
			c.blocks.Set(blocks)
		})
	}()
}

// History belongs to this desktop session, independently of the log buffer.
type consoleHistory struct{ commands []string }

func (h *consoleHistory) record(command string) {
	if n := len(h.commands); n > 0 && h.commands[n-1] == command {
		return
	}
	h.commands = append(h.commands, command)
	if len(h.commands) > 100 {
		h.commands = slices.Delete(h.commands, 0, 1)
	}
}

func (c *nativeConsole) historyKey(k ui.TextKey, field *ui.TextAreaElement) bool {
	if k.Mods != 0 || (k.Key != ui.KeyUp && k.Key != ui.KeyDown) {
		return false
	}
	commands := c.history.commands
	n := len(commands)
	if n == 0 {
		return false
	}
	current := k.Text()
	if c.recalled == 0 {
		// Leave vertical editing in a multiline draft to the text area.
		if k.Key == ui.KeyDown || strings.Contains(current, "\n") {
			return false
		}
		c.draft = current
	}
	if k.Key == ui.KeyUp {
		c.recalled = min(n, c.recalled+1)
	} else {
		c.recalled--
	}
	if c.recalled == 0 {
		field.ReplaceText(0, math.MaxInt, c.draft)
	} else {
		field.ReplaceText(0, math.MaxInt, commands[n-c.recalled])
	}
	return true
}
