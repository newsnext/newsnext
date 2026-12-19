package feedvalue

import (
	"strings"
	"unicode/utf8"
)

const defaultTruncationSuffix = "..."

func normalizeWhitespace(input string) string {
	var result strings.Builder
	for word := range strings.FieldsFuncSeq(input, Whitespace) {
		if result.Len() > 0 {
			result.WriteByte(' ')
		}
		result.WriteString(word)
	}
	return result.String()
}

// truncate limits the result to length Unicode code points, including the suffix.
func truncate(input string, length int, suffix string) string {
	if len(input) <= length || len(truncateRunes(input, length)) == len(input) {
		return input
	}
	suffix = truncateRunes(suffix, length)
	return truncateRunes(input, length-utf8.RuneCountInString(suffix)) + suffix
}

func truncateRunes(s string, limit int) string {
	for index := range s {
		if limit == 0 {
			return s[:index]
		}
		limit--
	}
	return s
}
