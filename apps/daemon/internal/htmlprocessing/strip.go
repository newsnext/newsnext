package htmlprocessing

import (
	"context"
	"strings"
)

// Strip keeps the Source transform's text semantics, including literal entities
// and tolerant handling of unclosed markup. It does not parse or decode a DOM.
func Strip(ctx context.Context, input string) (string, error) {
	if err := checkInput(ctx, input); err != nil {
		return "", err
	}
	blocks := [][2]string{{"<script", "</script>"}, {"<style", "</style>"}, {"<!--", "-->"}, {"<", ">"}}
	var result strings.Builder
	cursor := 0
	for cursor < len(input) {
		if err := ctx.Err(); err != nil {
			return "", err
		}
		offset := strings.IndexByte(input[cursor:], '<')
		if offset < 0 {
			result.WriteString(input[cursor:])
			break
		}
		start := cursor + offset
		result.WriteString(input[cursor:start])
		for index := 0; index < len(blocks); index++ {
			block := blocks[index]
			if !strings.HasPrefix(input[start:], block[0]) {
				continue
			}
			end := strings.Index(input[start+len(block[0]):], block[1])
			if end >= 0 {
				cursor = start + len(block[0]) + end + len(block[1])
				break
			}
			blocks = append(blocks[:index], blocks[index+1:]...)
			index--
		}
		if cursor <= start {
			result.WriteString(input[start:])
			break
		}
	}
	return result.String(), ctx.Err()
}
