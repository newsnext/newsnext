package app

import (
	"slices"
	"strings"

	"github.com/egoist/mygo/transfer"
	"github.com/egoist/mygo/ui"
)

func (c *nativeConsole) selectOne(id int) {
	c.multi.Clear()
	c.anchor = id
	c.selected.Set(id)
}

func (c *nativeConsole) chooseBlock(id int, mods ui.Modifiers) {
	if mods&ui.Shift != 0 {
		blocks := c.shown()
		a := blockIndex(blocks, c.anchor)
		b := blockIndex(blocks, id)
		if a >= 0 && b >= 0 {
			c.multi.Clear()
			for _, block := range blocks[min(a, b) : max(a, b)+1] {
				c.multi.Add(block.id)
			}
			c.selected.Set(id)
			return
		}
	}
	if mods&ui.Cmd != 0 {
		if c.multi.PeekLen() == 0 && c.anchor != 0 {
			c.multi.Add(c.anchor)
		}
		c.multi.Toggle(id)
		if c.multi.PeekLen() == 0 {
			c.selectOne(0)
			return
		}
		c.anchor = id
		c.selected.Set(id)
		return
	}
	c.selectOne(id)
}

func (c *nativeConsole) copyBlocks() string {
	if c.multi.PeekLen() == 0 {
		if i := c.selectedIndex(); i >= 0 {
			return c.shown()[i].copyText()
		}
		return ""
	}
	var lines []string
	for _, b := range c.shown() {
		if c.multi.PeekHas(b.id) {
			lines = append(lines, b.copyText())
		}
	}
	return strings.Join(lines, "\n")
}

// Only the message ends a row. The preceding time, type and source are
// separate text elements on the same line.
type consoleBodies map[uint64]consoleBody

type consoleBody struct {
	row   ui.ListRow
	depth int
}

func (bodies consoleBodies) text(parts []ui.SelectedText) string {
	var out strings.Builder
	var newline bool
	for i, p := range parts {
		body, end := bodies[p.Element.ID()]
		if i > 0 {
			if newline {
				out.WriteByte('\n')
				out.WriteString(strings.Repeat("  ", body.depth))
			} else {
				out.WriteString("  ")
			}
		}
		out.WriteString(string([]rune(p.Text)[p.Start:p.End]))
		newline = end
	}
	return out.String()
}

func (c *nativeConsole) bindSelection(list *ui.ListElement[consoleRow, consoleKey], bodies consoleBodies, move func(int)) {
	ctx := ui.Current()
	list.Selectable().CopyData(func(parts []ui.SelectedText) transfer.Data {
		if c.multi.PeekLen() > 0 {
			return transfer.TextData(c.copyBlocks())
		}
		return transfer.TextData(bodies.text(parts))
	}).OnKey(func(k ui.KeyEvent) bool {
		switch k.Mods {
		case ui.Cmd:
			switch k.Key {
			case ui.KeyA:
				c.multi.Clear()
				for _, b := range c.shown() {
					c.multi.Add(b.id)
				}
				return true
			case ui.KeyC:
				if c.multi.PeekLen() > 0 || len(list.SelectedTexts()) == 0 {
					ctx.WriteClipboard(c.copyBlocks())
					return true
				}
			}
		case 0:
			switch k.Key {
			case ui.KeyUp:
				move(-1)
				return true
			case ui.KeyDown:
				move(1)
				return true
			}
		}
		return false
	})
	// Keep the drag anchor mounted as the virtual list scrolls.
	kept := ui.NewMemoFunc(func() []int {
		var indices []int
		for _, p := range list.SelectedTexts() {
			if body, ok := bodies[p.Element.ID()]; ok {
				indices = append(indices, body.row.Index())
			}
		}
		return indices
	}, slices.Equal[[]int])
	list.Keep(kept.Get)
}
