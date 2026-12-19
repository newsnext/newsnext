package server

import (
	"context"
	"fmt"
	"net/url"
	"strings"
	"unicode/utf8"

	"github.com/dlclark/regexp2/v2"

	"newsnext/server/internal/feedvalue"
)

// A segment consists of literal-prefixed captures and a final literal. In
// :section-postdate-:page(\d+)?, "-postdate-" belongs to the second capture.
// Only that capture's final separator is omitted with it.
type radarCapture struct {
	prefix, name      string
	constraint        *regexp2.Regexp
	excludesSeparator bool
}

type radarSegment struct {
	captures                       []radarCapture
	literal                        string
	optional, many, optionalSuffix bool
}

func parseRadarSegment(part string) (radarSegment, error) {
	var s radarSegment
	switch part {
	case "*":
		return s, nil
	case "**":
		return radarSegment{many: true, optional: true}, nil
	}
	if tail, ok := strings.CutPrefix(part, "*"); ok {
		if feedIdentifierPrefix(tail) != tail {
			return s, fmt.Errorf("expected a named remainder")
		}
		return radarSegment{many: true, captures: []radarCapture{{name: tail}}}, nil
	}

	rest, optional := strings.CutSuffix(part, "?")
	for {
		prefix, next, found := strings.Cut(rest, ":")
		if strings.ContainsAny(prefix, "*?#()[]{}\\") {
			return s, fmt.Errorf("unexpected character in literal %q", prefix)
		}
		if !found {
			s.literal = prefix
			break
		}
		if prefix == "" && len(s.captures) > 0 {
			return s, fmt.Errorf("separate captures with a literal")
		}
		c := radarCapture{prefix: prefix, name: feedIdentifierPrefix(next)}
		if c.name == "" {
			return s, fmt.Errorf("expected a capture name")
		}
		rest = next[len(c.name):]
		if strings.HasPrefix(rest, "(") {
			var err error
			rest, err = c.parseConstraint(rest[1:])
			if err != nil {
				return s, fmt.Errorf("constraint for %q: %w", c.name, err)
			}
		}
		s.captures = append(s.captures, c)
	}
	if optional {
		if len(s.captures) == 0 || s.literal != "" {
			return s, fmt.Errorf("place ? directly after the final parameter")
		}
		prefix := s.captures[len(s.captures)-1].prefix
		switch {
		case prefix == "":
			s.optional = true
		case (len(s.captures) > 1 || len(prefix) > 1) && (strings.HasSuffix(prefix, "-") || strings.HasSuffix(prefix, ".")):
			s.optionalSuffix = true
		default:
			return s, fmt.Errorf("separate an optional suffix with - or .")
		}
	}
	return s, nil
}

// Keep authored constraints independent. Anchors and alternatives apply to
// just one capture, and route literals never become regular expressions.
func (c *radarCapture) parseConstraint(input string) (string, error) {
	escaped, class := false, false
	for i, char := range input {
		if escaped {
			escaped = false
			continue
		}
		switch {
		case char == '\\':
			escaped = true
		case class:
			class = char != ']'
		case char == '[':
			class = true
		case char == '(' || i == 0 && char == '?':
			return "", fmt.Errorf("nested groups are not supported")
		case char == ')':
			re, err := feedvalue.CompileRegex("^(?:" + input[:i] + ")$")
			if err != nil {
				return "", err
			}
			if empty, err := re.MatchString(""); err != nil || empty {
				return "", fmt.Errorf("expected a constraint requiring a nonempty value")
			}
			c.constraint = re
			c.excludesSeparator = c.excludesFinalSeparator(input[:i])
			return input[i+1:], nil
		}
	}
	return "", fmt.Errorf("unclosed constraint")
}

// Testing one character proves exclusion only for a single repeated class.
// More complex expressions still need to try earlier splits.
func (c radarCapture) excludesFinalSeparator(pattern string) bool {
	if !strings.HasSuffix(c.prefix, "-") && !strings.HasSuffix(c.prefix, ".") {
		return false
	}
	if pattern == `\d+` || pattern == `\w+` || pattern == `\s+` {
		return true
	}
	if !strings.HasPrefix(pattern, "[") || !strings.HasSuffix(pattern, "]+") ||
		strings.ContainsAny(pattern[1:len(pattern)-2], `[]\`) {
		return false
	}
	matched, err := c.constraint.MatchString(c.prefix[len(c.prefix)-1:])
	return err == nil && !matched
}

func (s radarSegment) match(ctx context.Context, part string, params Object, budget *int) (bool, error) {
	// Prefer the full form. If the suffix is absent, keep the literal before
	// its separator and match the remaining captures without reparsing.
	ok, err := s.matchRequired(ctx, part, params, budget)
	if ok || err != nil || !s.optionalSuffix {
		return ok, err
	}
	last := len(s.captures) - 1
	prefix := s.captures[last].prefix
	s.captures, s.literal = s.captures[:last], prefix[:len(prefix)-1]
	return s.matchRequired(ctx, part, params, budget)
}

func (s radarSegment) matchRequired(ctx context.Context, part string, params Object, budget *int) (bool, error) {
	if len(s.captures) == 0 {
		return s.literal == "" || strings.EqualFold(s.literal, part), nil
	}
	prefix := s.captures[0].prefix
	start, end := len(prefix), len(part)-len(s.literal)
	if start >= end || !strings.EqualFold(part[:start], prefix) || !strings.EqualFold(part[end:], s.literal) {
		return false, nil
	}
	return matchRadarCaptures(ctx, s.captures, part[start:end], params, budget)
}

// Prefer the longest left capture that permits all remaining captures.
// Each candidate consumes the shared path budget, including unsuccessful
// splits. Publish captures only after the rest of the segment has matched.
func matchRadarCaptures(ctx context.Context, captures []radarCapture, input string, params Object, budget *int) (bool, error) {
	first := captures[0]
	if len(captures) == 1 {
		value, ok, err := first.value(ctx, input)
		if ok && params != nil {
			params[first.name] = value
		}
		return ok, err
	}
	separator := captures[1].prefix
	exclusive := len(captures) == 2 && captures[1].excludesSeparator
	for i := len(input) - len(separator) - 1; i > 0; i-- {
		*budget -= len(separator)
		if *budget < 0 {
			return false, errRadarPathLimit
		}
		// Moving the split left adds one byte to the suffix. Once it
		// includes a forbidden separator, no earlier split can work.
		if exclusive && input[i+len(separator)] == separator[len(separator)-1] {
			break
		}
		if !strings.EqualFold(input[i:i+len(separator)], separator) {
			continue
		}
		*budget -= len(input)
		if *budget < 0 {
			return false, errRadarPathLimit
		}
		value, ok, err := first.value(ctx, input[:i])
		if err != nil {
			return false, err
		}
		if !ok {
			continue
		}
		ok, err = matchRadarCaptures(ctx, captures[1:], input[i+len(separator):], params, budget)
		if err != nil {
			return false, err
		}
		if ok {
			if params != nil {
				params[first.name] = value
			}
			return true, nil
		}
	}
	return false, nil
}

func (c radarCapture) value(ctx context.Context, raw string) (string, bool, error) {
	if c.constraint != nil {
		matched, err := feedvalue.MatchRegex(ctx, c.constraint, raw)
		if err != nil || !matched {
			return "", false, err
		}
	}
	v, err := url.PathUnescape(raw)
	return v, err == nil && v != "" && utf8.ValidString(v), nil
}
