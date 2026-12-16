package app

import (
	"bytes"
	"cmp"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/MoeForge/moego/json"
	"github.com/egoist/mygo/ui"
)

type consoleBlock struct {
	id   int
	kind string
	rows []consoleRow
}

type consoleLogHeader struct{ stamp, target string }

type consoleKey struct{ block, index int }
type consoleRow struct {
	key             consoleKey
	kind, text      string
	depth, end      int
	json            bool
	closing         string
	header          *consoleLogHeader
	folded          *ui.Signal[bool]
	match           *regexp.Regexp
	reveal          bool
	parent, ordinal int
}

func (b *consoleBlock) output(kind, text string, header ...consoleLogHeader) {
	start := len(b.rows)
	b.appendRows(kind, text)
	if len(header) > 0 {
		b.rows[start].header = &header[0]
		return
	}
	target := "console"
	if b.kind == "input" || kind == "result" {
		target = "eval"
	}
	b.rows[start].header = &consoleLogHeader{time.Now().Format("15:04:05"), target}
}

// Indent preserves key order, duplicate keys and number spelling. Track depth
// separately so a deeply nested value doesn't allocate its indentation.
func (b *consoleBlock) appendRows(kind, text string) {
	raw := strings.TrimSpace(text)
	if kind != "input" && len(raw) > 0 && (raw[0] == '{' || raw[0] == '[') {
		var pretty bytes.Buffer
		if json.Indent(&pretty, []byte(raw), "", "") == nil {
			var stack []int
			var counts []int
			for line := range strings.SplitSeq(pretty.String(), "\n") {
				closing := -1
				if strings.HasPrefix(line, "}") || strings.HasPrefix(line, "]") {
					start := stack[len(stack)-1]
					stack = stack[:len(stack)-1]
					counts = counts[:len(counts)-1]
					closing = start
					b.rows[start].end = len(b.rows)
					b.rows[start].closing = line
				}
				row := consoleRow{kind: kind, text: line, depth: len(stack), json: true, parent: -1}
				if closing >= 0 {
					row.parent = closing
				} else if n := len(stack); n > 0 {
					row.parent = stack[n-1]
					row.ordinal = counts[n-1]
					counts[n-1]++
				}
				if strings.HasSuffix(line, "{") || strings.HasSuffix(line, "[") {
					stack = append(stack, len(b.rows))
					counts = append(counts, 0)
					row.folded = ui.NewSignal(row.depth >= 2)
				}
				b.rows = append(b.rows, row)
			}
			return
		}
	}
	b.rows = append(b.rows, consoleRow{kind: kind, text: text})
}

func (b consoleBlock) copyText() string {
	var out strings.Builder
	for i, r := range b.rows {
		if i > 0 {
			out.WriteByte('\n')
		}
		out.WriteString(strings.Repeat("  ", r.depth))
		if r.header != nil && b.kind != "input" {
			out.WriteString(r.header.stamp + "  " + strings.ToUpper(r.kind) + "  " + r.header.target)
			if r.text != "" {
				out.WriteString("  ")
			}
		}
		if r.kind == "input" {
			out.WriteString("› ")
		}
		out.WriteString(r.text)
	}
	return out.String()
}

func (c *nativeConsole) visibleRows() []consoleRow {
	var rows []consoleRow
	for _, b := range c.shown() {
		for i := 0; i < len(b.rows); i++ {
			r := b.rows[i]
			r.key = consoleKey{b.id, i}
			rows = append(rows, r)
			if r.collapsed() {
				i = r.end
			}
		}
	}
	return rows
}

// Both the buffer and its filtered view preserve increasing block IDs.
func blockIndex(blocks []consoleBlock, id int) int {
	i, ok := slices.BinarySearchFunc(blocks, id, func(b consoleBlock, id int) int { return cmp.Compare(b.id, id) })
	if !ok {
		return -1
	}
	return i
}

func (c *nativeConsole) selectedIndex() int {
	blocks := c.shown()
	if i := blockIndex(blocks, c.selected.Get()); i >= 0 {
		return i
	}
	return len(blocks) - 1
}

func (r consoleRow) label() string {
	switch r.kind {
	case "input":
		return "IN"
	case "result":
		return "OUT"
	}
	return strings.ToUpper(r.kind)
}

func (r consoleRow) collapsed() bool { return r.folded != nil && !r.reveal && r.folded.Get() }

func (c *nativeConsole) filteredBlocks() []consoleBlock {
	blocks := c.blocks.Get()
	query, level := strings.TrimSpace(c.query.Get()), c.level.Get()
	if query == "" && level == "all" {
		return blocks
	}
	var pattern *regexp.Regexp
	if query != "" {
		var err error
		pattern, err = regexp.Compile("(?i)" + regexp.QuoteMeta(query))
		if err != nil {
			return nil
		}
	}
	var matches []consoleBlock
	for _, b := range blocks {
		pinned := c.reveal.Get() == b.id
		if !pinned && level != "all" && !(level == "eval" && b.kind == "input") && !slices.ContainsFunc(b.rows, func(r consoleRow) bool { return r.kind == level }) {
			continue
		}
		if pattern != nil {
			var rows []consoleRow
			for i, r := range b.rows {
				if !pattern.MatchString(r.text) && (r.header == nil || !pattern.MatchString(r.header.stamp+" "+r.label()+" "+r.header.target)) {
					continue
				}
				if rows == nil {
					rows = slices.Clone(b.rows)
				}
				rows[i].match = pattern
				// Only the filtered copy expands ancestors. Original folds survive the search.
				if r.json {
					for parent := r.parent; parent >= 0 && !rows[parent].reveal; parent = rows[parent].parent {
						rows[parent].reveal = true
					}
				}
			}
			if rows != nil {
				b.rows = rows
			} else if !pinned {
				continue
			}
		}
		matches = append(matches, b)
	}
	return matches
}
