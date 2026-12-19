package feedvalue

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"unicode/utf16"

	"github.com/dlclark/regexp2/v2"
)

func compileFieldRegex(op string, options map[string]any) (Transform, error) {
	expression, err := CompileRegex(text(options["pattern"]))
	if err != nil {
		return nil, err
	}
	group := integerOption(options, "group", 1)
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
		units, err := regexInput(input)
		if err != nil {
			return nil, err
		}
		match, err := expression.FindRunesMatch(units)
		if err != nil {
			return nil, errors.New("Field regex match failed")
		}
		var out fieldRegexOutput
		if op == "regex_extract" {
			if match != nil {
				if group < 0 || group > 99 {
					return nil, errors.New("The regex_extract group must be an integer from 0 through 99")
				}
				if capture := match.GroupByNumber(group); capture != nil {
					out.writeUnits(capture.Runes())
				}
			}
			return out.result()
		}
		if match == nil {
			return input, nil
		}
		// regexp2.Replace uses .NET substitution syntax. Expand JS captures
		// explicitly to bound repeated prefix/suffix replacements as we go.
		offset := 0
		for match != nil {
			if err := ctx.Err(); err != nil {
				return nil, err
			}
			out.writeUnits(units[offset:match.RuneIndex])
			offset = match.RuneIndex + match.RuneLength
			if err := appendFieldReplacement(&out, replacement, units, match, hasNames); err != nil {
				return nil, err
			}
			match, err = expression.FindNextMatch(match)
			if err != nil {
				return nil, errors.New("Field regex match failed")
			}
		}
		out.writeUnits(units[offset:])
		return out.result()
	}, nil
}

// A UTF-16 pair can span adjacent captures, matches or unmodified text.
// Defer a trailing high surrogate until the next nonempty output fragment.
type fieldRegexOutput struct {
	strings.Builder
	high rune
}

func (out *fieldRegexOutput) flushHigh() {
	if out.high != 0 {
		out.WriteRune('\uFFFD')
		out.high = 0
	}
}

func (out *fieldRegexOutput) result() (string, error) {
	out.flushHigh()
	if out.Len() > maxTransformBytes {
		return "", errTransformSize
	}
	return out.String(), nil
}

func (out *fieldRegexOutput) writeUnits(units []rune) {
	for _, unit := range units {
		if out.high != 0 {
			decoded := utf16.DecodeRune(out.high, unit)
			out.high = 0
			out.WriteRune(decoded)
			if decoded != '\uFFFD' {
				continue
			}
		}
		if unit >= 0xD800 && unit <= 0xDBFF {
			out.high = unit
		} else {
			out.WriteRune(unit)
		}
	}
}

func (out *fieldRegexOutput) writeLiteral(text string) {
	if text != "" {
		out.flushHigh()
		out.WriteString(text)
	}
}

func appendFieldReplacement(out *fieldRegexOutput, replacement string, input []rune, match *regexp2.Match, hasNames bool) error {
	for replacement != "" {
		if out.Len() > maxTransformBytes {
			return errTransformSize
		}
		literal, rest, found := strings.Cut(replacement, "$")
		out.writeLiteral(literal)
		if !found {
			return nil
		}
		if rest == "" {
			out.writeLiteral("$")
			return nil
		}
		replacement = rest[1:]
		var capture *regexp2.Group
		switch token := rest[0]; {
		case token == '$':
			out.writeLiteral("$")
		case token == '&':
			capture = &match.Group
		case token == '`':
			out.writeUnits(input[:match.RuneIndex])
		case token == '\'':
			out.writeUnits(input[match.RuneIndex+match.RuneLength:])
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
				out.writeLiteral("$")
				replacement = rest
			}
		case token == '<' && hasNames && strings.Contains(replacement, ">"):
			name, tail, _ := strings.Cut(replacement, ">")
			replacement = tail
			capture = match.GroupByName(name)
		default:
			out.writeLiteral("$")
			replacement = rest
		}
		if capture != nil {
			out.writeUnits(capture.Runes())
		}
	}
	return nil
}
