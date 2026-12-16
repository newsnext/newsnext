package app

import (
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/MoeForge/moego/json"
	"github.com/egoist/mygo/ui"
	"newsnext/desktop/internal/app/locales"
)

var consoleIdentifier = regexp.MustCompile(`^[A-Za-z_$][A-Za-z0-9_$]*$`)

func (c *nativeConsole) jsonMenu(ctx *ui.Context, m *ui.Menu, row consoleRow) {
	blocks := c.blocks.Peek()
	i := blockIndex(blocks, row.key.block)
	if i < 0 {
		return
	}
	rows := blocks[i].rows
	index := row.key.index
	if strings.HasPrefix(row.text, "}") || strings.HasPrefix(row.text, "]") {
		index = row.parent
	}
	m.Item(locales.ConsoleCopyValue()).OnClick(func() { ctx.WriteClipboard(consoleJSONValue(rows, index, true)) })
	m.Item(locales.ConsoleCopyPath()).OnClick(func() { ctx.WriteClipboard(consoleJSONPath(rows, index)) })
	m.Item(locales.ConsoleCopyJSON()).OnClick(func() {
		root := index
		for rows[root].parent >= 0 {
			root = rows[root].parent
		}
		ctx.WriteClipboard(consoleJSONValue(rows, root, false))
	})
	m.Separator()
	m.EditItems()
}

func consoleJSONPath(rows []consoleRow, index int) string {
	var parts []string
	for rows[index].parent >= 0 {
		row := rows[index]
		key, _ := consoleJSONParts(row.text)
		if key == "" {
			parts = append(parts, "["+strconv.Itoa(row.ordinal)+"]")
		} else {
			quoted := strings.TrimSuffix(key, ": ")
			var name string
			if json.Unmarshal([]byte(quoted), &name) == nil && consoleIdentifier.MatchString(name) {
				parts = append(parts, "."+name)
			} else {
				parts = append(parts, "["+quoted+"]")
			}
		}
		index = row.parent
	}
	slices.Reverse(parts)
	return "$" + strings.Join(parts, "")
}

// Reuse the formatted rows to keep object order and full numeric precision.
func consoleJSONValue(rows []consoleRow, index int, unquote bool) string {
	row := rows[index]
	_, value := consoleJSONParts(row.text)
	value = strings.TrimSuffix(value, ",")
	if unquote && strings.HasPrefix(value, `"`) {
		var text string
		if json.Unmarshal([]byte(value), &text) == nil {
			return text
		}
	}
	if row.end == 0 {
		return value
	}
	var out strings.Builder
	out.WriteString(value)
	for i := index + 1; i <= row.end; i++ {
		out.WriteByte('\n')
		out.WriteString(strings.Repeat("  ", rows[i].depth-row.depth))
		if i == row.end {
			out.WriteString(strings.TrimSuffix(rows[i].text, ","))
		} else {
			out.WriteString(rows[i].text)
		}
	}
	return out.String()
}
