package server

import (
	"context"
	"fmt"
	"math"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf16"

	"github.com/MoeForge/moejs/engine"
	"github.com/dlclark/regexp2/v2"
	whatwg "github.com/nationallibraryofnorway/whatwg-url/url"
)

type undefinedFeedValue struct{}

var feedUndefined = undefinedFeedValue{}

func feedWhitespace(character rune) bool {
	return character == '\t' || character == '\n' || character == '\v' || character == '\f' || character == '\r' || character == '\u2028' || character == '\u2029' || character == '\ufeff' || unicode.Is(unicode.Zs, character)
}

func feedString(value any) string {
	switch value := value.(type) {
	case undefinedFeedValue:
		return "undefined"
	case nil:
		return "null"
	case string:
		return value
	case bool:
		if value {
			return "true"
		}
		return "false"
	case []any:
		parts := make([]string, len(value))
		for index, item := range value {
			if item != nil {
				parts[index] = feedString(item)
			}
		}
		return strings.Join(parts, ",")
	case map[string]any:
		return "[object Object]"
	default:
		return engine.NumberToGoString(number(value))
	}
}

func feedNumber(value any) float64 {
	switch value := value.(type) {
	case undefinedFeedValue:
		return math.NaN()
	case nil:
		return 0
	case bool:
		if value {
			return 1
		}
		return 0
	case string:
		return engine.StringToNumber(engine.FromGoString(value))
	case []any:
		return feedNumber(feedString(value))
	case map[string]any:
		return math.NaN()
	default:
		return number(value)
	}
}

func feedStringConvertible(value any) bool {
	if record, ok := value.(map[string]any); ok {
		_, overridden := record["toString"]
		return !overridden
	}
	if values, ok := value.([]any); ok {
		for _, value := range values {
			if !feedStringConvertible(value) {
				return false
			}
		}
	}
	return true
}

func feedTruthy(value any) bool {
	switch value := value.(type) {
	case undefinedFeedValue, nil:
		return false
	case bool:
		return value
	case string:
		return value != ""
	case map[string]any, []any:
		return true
	default:
		number := number(value)
		return number != 0 && !math.IsNaN(number)
	}
}

func feedUTF16(value string) []rune {
	result := make([]rune, 0, feedTextLength(value))
	for _, character := range value {
		if character > 0xffff {
			high, low := utf16.EncodeRune(character)
			result = append(result, high, low)
		} else {
			result = append(result, character)
		}
	}
	return result
}

func feedTextLength(value string) int {
	length := 0
	for _, character := range value {
		length++
		if character > 0xffff {
			length++
		}
	}
	return length
}

var feedRegexes = struct {
	sync.Mutex
	entries map[string]*regexp2.Regexp
}{entries: map[string]*regexp2.Regexp{}}

func compileFeedRegex(pattern string) (*regexp2.Regexp, error) {
	if pattern == "" {
		return nil, fmt.Errorf("A regex pattern cannot be empty")
	}
	if feedTextLength(pattern) > 500 {
		return nil, fmt.Errorf("A regex pattern cannot exceed 500 characters")
	}
	groups := []bool{}
	escaped, characterClass := false, false
	for index, character := range pattern {
		if escaped {
			escaped = false
			continue
		}
		if character == '\\' {
			escaped = true
			continue
		}
		if character == '[' {
			characterClass = true
			continue
		}
		if character == ']' && characterClass {
			characterClass = false
			continue
		}
		if characterClass {
			continue
		}
		if character == '(' {
			groups = append(groups, false)
		} else if character == ')' {
			quantified := false
			if len(groups) > 0 {
				quantified = groups[len(groups)-1]
				groups = groups[:len(groups)-1]
			}
			outer := feedRegexQuantifier(pattern, index+1)
			if quantified && outer {
				return nil, fmt.Errorf("Nested quantified groups are not allowed")
			}
			if len(groups) > 0 && (quantified || outer) {
				groups[len(groups)-1] = true
			}
		} else if len(groups) > 0 && feedRegexQuantifier(pattern, index) && !(character == '?' && index > 0 && pattern[index-1] == '(') {
			groups[len(groups)-1] = true
		}
	}
	feedRegexes.Lock()
	defer feedRegexes.Unlock()
	compiled := feedRegexes.entries[pattern]
	if compiled == nil {
		var source strings.Builder
		for _, character := range pattern {
			if character > 0xffff {
				high, low := utf16.EncodeRune(character)
				fmt.Fprintf(&source, `\u%04x\u%04x`, high, low)
			} else {
				source.WriteRune(character)
			}
		}
		var err error
		compiled, err = regexp2.Compile(source.String(), regexp2.ECMAScript)
		if err != nil {
			return nil, fmt.Errorf("Invalid regex pattern")
		}
		compiled.MatchTimeout = 50 * time.Millisecond
		if len(feedRegexes.entries) >= 256 {
			for key := range feedRegexes.entries {
				delete(feedRegexes.entries, key)
				break
			}
		}
		feedRegexes.entries[pattern] = compiled
	}
	return compiled, nil
}

func feedRegexQuantifier(pattern string, index int) bool {
	if index >= len(pattern) {
		return false
	}
	if strings.ContainsRune("*+?", rune(pattern[index])) {
		return true
	}
	if pattern[index] != '{' {
		return false
	}
	start := index + 1
	index = start
	for index < len(pattern) && pattern[index] >= '0' && pattern[index] <= '9' {
		index++
	}
	if index == start {
		return false
	}
	if index < len(pattern) && pattern[index] == ',' {
		index++
		for index < len(pattern) && pattern[index] >= '0' && pattern[index] <= '9' {
			index++
		}
	}
	return index < len(pattern) && pattern[index] == '}'
}

func matchFeedRegex(ctx context.Context, compiled *regexp2.Regexp, value string) (bool, error) {
	if err := ctx.Err(); err != nil {
		return false, err
	}
	if feedTextLength(value) > 20000 {
		return false, nil
	}
	matched, err := compiled.MatchRunes(feedUTF16(value))
	if ctx.Err() != nil {
		return false, ctx.Err()
	}
	return matched && err == nil, nil
}

func parseFeedParam(ctx context.Context, param Object, value any) (any, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if _, missing := value.(undefinedFeedValue); value == nil || missing {
		var ok bool
		value, ok = param["default"]
		if !ok {
			value = feedUndefined
		}
	}
	if input, ok := value.(string); ok {
		value = strings.TrimFunc(input, feedWhitespace)
	} else if inputs, ok := value.([]any); ok {
		trimmed := append([]any{}, inputs...)
		for index, input := range inputs {
			if input, ok := input.(string); ok {
				trimmed[index] = strings.TrimFunc(input, feedWhitespace)
			}
		}
		value = trimmed
	}
	failure := func(detail string) (any, error) {
		return nil, invalid(fmt.Sprintf("Invalid value for '%s'%s", text(param["title"]), detail))
	}
	if boolean(param["required"]) {
		if input, ok := value.(string); ok && input == "" {
			return failure(": expected a non-empty value")
		}
		if inputs, ok := value.([]any); ok && len(inputs) == 0 {
			return failure(": expected a non-empty value")
		}
	}
	if param["type"] != "switch" && !feedStringConvertible(value) {
		return nil, fmt.Errorf("Cannot convert object to primitive value")
	}
	switch param["type"] {
	case "number":
		value = feedNumber(value)
		numeric := value.(float64)
		if math.IsNaN(numeric) || math.IsInf(numeric, 0) {
			return failure(": expected a number")
		}
		if minimum, ok := param["min"]; ok && numeric < number(minimum) {
			return failure(": expected a number >= " + feedString(minimum))
		}
		if maximum, ok := param["max"]; ok && numeric > number(maximum) {
			return failure(": expected a number <= " + feedString(maximum))
		}
	case "switch":
		switch value {
		case true, "true", "1", float64(1), 1:
			value = true
		case false, "false", "0", float64(0), 0:
			value = false
		default:
			return failure(": expected a switch value")
		}
	case "multiselect":
		values := []any{}
		if inputs, ok := value.([]any); ok {
			for _, input := range inputs {
				values = append(values, feedString(input))
			}
		} else {
			for _, input := range strings.Split(feedString(value), ",") {
				if input = strings.TrimFunc(input, feedWhitespace); input != "" {
					values = append(values, input)
				}
			}
		}
		value = values
		for _, input := range values {
			if !feedOptionAllowed(param, input) {
				return nil, invalid(fmt.Sprintf("Invalid value '%s' for '%s'", input, text(param["title"])))
			}
		}
	case "text", "url", "select":
		value = feedString(value)
		if param["type"] == "select" && !feedOptionAllowed(param, value) {
			return failure("")
		}
		if param["type"] == "url" {
			parsed, err := whatwg.Parse(value.(string))
			if err != nil || (parsed.Scheme() != "http" && parsed.Scheme() != "https") {
				return failure(": expected an HTTP(S) URL")
			}
		}
	}
	validation := object(param["validate"])
	var regex *regexp2.Regexp
	if pattern, ok := validation["regex"].(string); ok {
		var err error
		regex, err = compileFeedRegex(pattern)
		if err != nil {
			return nil, err
		}
	}
	values, ok := value.([]any)
	if !ok {
		values = []any{value}
	}
	for _, input := range values {
		text := feedString(input)
		if text == "" {
			continue
		}
		if validation["format"] == "digits" {
			for _, character := range text {
				if character < '0' || character > '9' {
					return failure(": expected digits")
				}
			}
		}
		if regex != nil {
			matches, err := matchFeedRegex(ctx, regex, text)
			if err != nil {
				return nil, err
			}
			if !matches {
				return failure("")
			}
		}
	}
	return value, nil
}

func feedOptionAllowed(param Object, value any) bool {
	for _, option := range array(param["values"]) {
		if object(option)["value"] == value {
			return true
		}
	}
	return false
}

func normalizeFeedParams(ctx context.Context, feed, params Object) (Object, error) {
	values := Object{}
	for key, definition := range object(feed["params"]) {
		value, ok := params[key]
		if !ok {
			value = feedUndefined
		}
		parsed, err := parseFeedParam(ctx, object(definition), value)
		if err != nil {
			return nil, err
		}
		values[key] = parsed
	}
	return values, ctx.Err()
}
