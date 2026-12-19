package server

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"unicode/utf16"

	"github.com/dlclark/regexp2/v2"
)

func compileFieldRegex(op string, options Object) (fieldTransform, error) {
	expression, err := compileFeedRegex(text(options["pattern"]))
	if err != nil {
		return nil, err
	}
	group := 1
	if n, ok := options["group"]; ok {
		group = int(number(n))
	}
	replacement := text(options["replacement"])
	hasNames := false
	for index, name := range expression.GetGroupNames() {
		if name != strconv.Itoa(index) {
			hasNames = true
			break
		}
	}
	return func(ctx context.Context, value any, _ string) (any, error) {
		input := fieldString(value)
		if feedTextLength(input) > 20000 {
			return nil, errors.New("A regex input cannot exceed 20000 characters")
		}
		// Feed patterns and capture offsets use JavaScript UTF-16 code units.
		units := feedUTF16(input)
		match, err := expression.FindRunesMatch(units)
		if err != nil {
			return nil, errors.New("Field regex match failed")
		}
		if op == "regex_extract" {
			if match != nil {
				if capture := match.GroupByNumber(group); capture != nil {
					return fieldRegexText(capture.Runes()), nil
				}
			}
			return "", nil
		}
		if match == nil {
			return input, nil
		}
		// regexp2.Replace uses .NET substitution syntax. Expand JS captures
		// explicitly to bound repeated prefix/suffix replacements as we go.
		var out strings.Builder
		offset := 0
		for match != nil {
			if err := ctx.Err(); err != nil {
				return nil, err
			}
			out.WriteString(fieldRegexText(units[offset:match.RuneIndex]))
			offset = match.RuneIndex + match.RuneLength
			if err := appendFieldReplacement(&out, replacement, units, match, hasNames); err != nil {
				return nil, err
			}
			match, err = expression.FindNextMatch(match)
			if err != nil {
				return nil, errors.New("Field regex match failed")
			}
		}
		out.WriteString(fieldRegexText(units[offset:]))
		return out.String(), nil
	}, nil
}

func fieldRegexText(units []rune) string {
	for _, u := range units {
		if utf16.IsSurrogate(u) {
			data := make([]uint16, len(units))
			for i, r := range units {
				data[i] = uint16(r)
			}
			return string(utf16.Decode(data))
		}
	}
	return string(units)
}

func appendFieldReplacement(out *strings.Builder, replacement string, input []rune, match *regexp2.Match, hasNames bool) error {
	for replacement != "" {
		if out.Len() > maxTransformBytes {
			return errors.New("Field transform result exceeds 16 MiB")
		}
		literal, rest, found := strings.Cut(replacement, "$")
		out.WriteString(literal)
		if !found {
			return nil
		}
		if rest == "" {
			out.WriteByte('$')
			return nil
		}
		replacement = rest[1:]
		var capture *regexp2.Group
		switch token := rest[0]; {
		case token == '$':
			out.WriteByte('$')
		case token == '&':
			capture = &match.Group
		case token == '`':
			out.WriteString(fieldRegexText(input[:match.RuneIndex]))
		case token == '\'':
			out.WriteString(fieldRegexText(input[match.RuneIndex+match.RuneLength:]))
		case token >= '0' && token <= '9':
			index := int(token - '0')
			if len(rest) > 1 && rest[1] >= '0' && rest[1] <= '9' {
				if both := index*10 + int(rest[1]-'0'); both > 0 && both < match.GroupCount() {
					index = both
					replacement = rest[2:]
				}
			}
			if index > 0 {
				capture = match.GroupByNumber(index)
			}
			if capture == nil {
				out.WriteByte('$')
				replacement = rest
			}
		case token == '<' && hasNames && strings.Contains(replacement, ">"):
			name, tail, _ := strings.Cut(replacement, ">")
			replacement = tail
			capture = match.GroupByName(name)
		default:
			out.WriteByte('$')
			replacement = rest
		}
		if capture != nil {
			out.WriteString(fieldRegexText(capture.Runes()))
		}
	}
	return nil
}
