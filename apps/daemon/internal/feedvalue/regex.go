package feedvalue

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"time"
	"unicode/utf16"

	"github.com/dlclark/regexp2/v2"
)

// Feed patterns, limits and capture offsets all use JavaScript UTF-16 units.
func regexInput(value string) ([]rune, error) {
	length := TextLength(value)
	if length > MaxRegexInput {
		return nil, ErrRegexInputLimit
	}
	result := make([]rune, 0, length)
	for _, character := range value {
		if character > 0xffff {
			high, low := utf16.EncodeRune(character)
			result = append(result, high, low)
		} else {
			result = append(result, character)
		}
	}
	return result, nil
}

var feedRegexes = struct {
	sync.Mutex
	entries map[string]*regexp2.Regexp
}{entries: map[string]*regexp2.Regexp{}}

func CompileRegex(pattern string) (*regexp2.Regexp, error) {
	if pattern == "" {
		return nil, fmt.Errorf("A regex pattern cannot be empty")
	}
	if TextLength(pattern) > 500 {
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

const MaxRegexInput = 20_000

var ErrRegexInputLimit = fmt.Errorf("A regex input cannot exceed %d characters", MaxRegexInput)

// Callers must distinguish an incomplete match from a normal mismatch when
// using the result to build a cached plan.
func MatchRegex(ctx context.Context, compiled *regexp2.Regexp, value string) (bool, error) {
	if err := ctx.Err(); err != nil {
		return false, err
	}
	units, err := regexInput(value)
	if err != nil {
		return false, err
	}
	matched, err := compiled.MatchRunes(units)
	if ctx.Err() != nil {
		return false, ctx.Err()
	}
	if err != nil {
		return false, fmt.Errorf("Feed regex match failed")
	}
	return matched, nil
}
