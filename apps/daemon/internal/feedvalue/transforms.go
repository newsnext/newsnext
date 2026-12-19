package feedvalue

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"

	"github.com/MoeForge/moego/regexp"
	whatwg "github.com/nationallibraryofnorway/whatwg-url/url"
	"golang.org/x/text/cases"
	"golang.org/x/text/language"

	"newsnext/server/internal/htmlprocessing"
)

func text(value any) string { s, _ := value.(string); return s }

type Transform func(context.Context, any, string) (any, error)

const maxTransformBytes = 16 << 20

var errTransformSize = errors.New("Field transform result exceeds 16 MiB")

// CompileTransforms prepares a declarative field pipeline.
// Each invocation supplies its own input, request URL and cancellation context.
func CompileTransforms(value any) (Transform, error) {
	if value == nil {
		return nil, nil
	}
	steps, list := value.([]any)
	if !list {
		steps = []any{value}
	}
	if len(steps) == 0 || len(steps) > 16 {
		return nil, errors.New("A field requires 1 to 16 transforms")
	}
	chain := make([]Transform, len(steps))
	for index, step := range steps {
		op, _ := step.(string)
		options, _ := step.(map[string]any)
		if op == "" {
			op = text(options["op"])
		}
		transform, err := compileFieldTransform(op, options)
		if err != nil {
			return nil, fmt.Errorf("Invalid %s transform: %w", op, err)
		}
		chain[index] = transform
	}
	return func(ctx context.Context, value any, requestURL string) (any, error) {
		if !StringConvertible(value) {
			return nil, errors.New("Cannot convert object to primitive value")
		}
		for _, transform := range chain {
			if err := ctx.Err(); err != nil {
				return nil, err
			}
			next, err := transform(ctx, value, requestURL)
			if err != nil {
				return nil, err
			}
			if len(text(next)) > maxTransformBytes {
				return nil, errTransformSize
			}
			value = next
		}
		return value, ctx.Err()
	}, nil
}

func fieldString(value any) string {
	if _, missing := value.(Undefined); value == nil || missing {
		return ""
	}
	return String(value)
}

func stringTransform(transform func(string) any) Transform {
	return func(_ context.Context, value any, _ string) (any, error) {
		return transform(fieldString(value)), nil
	}
}

// All integer options are non-negative. Reject fractional values before conversion.
func integerOption(options map[string]any, key string, fallback int) int {
	value, ok := options[key]
	if !ok {
		return fallback
	}
	if !IsFiniteNumber(value) {
		return -1
	}
	n := Number(value)
	if n < 0 || float64(int(n)) != n {
		return -1
	}
	return int(n)
}

func compileFieldTransform(op string, options map[string]any) (Transform, error) {
	switch op {
	case "strip_html":
		return func(ctx context.Context, value any, _ string) (any, error) {
			return htmlprocessing.Strip(ctx, fieldString(value))
		}, nil
	case "lowercase":
		return stringTransform(func(s string) any { return cases.Lower(language.Und).String(s) }), nil
	case "normalize_whitespace":
		return stringTransform(func(s string) any { return normalizeWhitespace(s) }), nil
	case "first_line", "normalize_lines":
		spacing := integerOption(options, "spacing", 1)
		if spacing < 1 || spacing > 4 {
			return nil, errors.New("The normalize_lines spacing must be an integer from 1 through 4")
		}
		separator := strings.Repeat("\n", spacing)
		return stringTransform(func(s string) any {
			var result strings.Builder
			for line := range strings.SplitSeq(s, "\n") {
				line = strings.TrimFunc(line, Whitespace)
				if line == "" {
					continue
				}
				if op == "first_line" {
					return line
				}
				if result.Len() > 0 {
					result.WriteString(separator)
				}
				result.WriteString(line)
			}
			if op == "first_line" {
				return nil
			}
			return result.String()
		}), nil
	case "truncate":
		length := integerOption(options, "length", -1)
		if length < 0 {
			return nil, errors.New("Invalid truncation length")
		}
		suffix, ok := options["suffix"].(string)
		if !ok {
			suffix = defaultTruncationSuffix
		}
		return func(_ context.Context, value any, _ string) (any, error) {
			input := fieldString(value)
			result := truncate(input, length, suffix)
			if result == input {
				return value, nil
			}
			return result, nil
		}, nil
	case "replace":
		search, replacement := text(options["search"]), text(options["replacement"])
		if search == "" {
			return nil, errors.New("Missing search text")
		}
		return func(_ context.Context, value any, _ string) (any, error) {
			s := fieldString(value)
			if extra := len(replacement) - len(search); extra > 0 && strings.Count(s, search) > (maxTransformBytes-len(s))/extra {
				return nil, errTransformSize
			}
			return strings.ReplaceAll(s, search, replacement), nil
		}, nil
	case "append":
		suffix := text(options["value"])
		return stringTransform(func(s string) any { return s + suffix }), nil
	case "absolute_url":
		return func(_ context.Context, value any, requestURL string) (any, error) {
			url := fieldString(value)
			if url == "" {
				return nil, nil
			}
			if requestURL == "" {
				return nil, errors.New("The absolute_url transform requires a base URL")
			}
			resolved, err := whatwg.ParseRef(requestURL, url)
			if err != nil {
				return nil, errors.New("Invalid URL")
			}
			return resolved.Href(false), nil
		}, nil
	case "favicon_url":
		return stringTransform(func(s string) any {
			url, err := whatwg.Parse(s)
			if err != nil {
				return ""
			}
			return "https://favicon.im/" + url.Hostname() + "?larger=true"
		}), nil
	case "css_url":
		return stringTransform(extractCSSURL), nil
	case "parse_compact_number":
		return func(_ context.Context, value any, _ string) (any, error) {
			n, ok := ParseCompactNumber(value)
			if !ok {
				return nil, nil
			}
			return n, nil
		}, nil
	case "seconds_to_ms", "timestamp_precision", "number_format":
		digits := integerOption(options, "maximumFractionDigits", 2)
		percent := options["style"] == "percent"
		if style, ok := options["style"]; ok && !percent && style != "decimal" {
			return nil, errors.New("Invalid number format style")
		}
		unit := float64(integerOption(options, "milliseconds", 0))
		if digits < 0 || digits > 20 || op == "timestamp_precision" && unit < 1 {
			return nil, errors.New("Invalid precision")
		}
		return func(_ context.Context, value any, _ string) (any, error) {
			if value == nil || value == "" {
				return nil, nil
			}
			n := ToNumber(value)
			switch op {
			case "seconds_to_ms":
				n *= 1000
			case "timestamp_precision":
				n = math.Floor(n/unit) * unit
			}
			if math.IsNaN(n) || math.IsInf(n, 0) {
				return nil, nil
			}
			if op == "number_format" {
				return formatFieldNumber(n, digits, percent), nil
			}
			return n, nil
		}, nil
	case "date_to_ms", "relative_date_to_ms":
		return compileFieldDate(op, options)
	case "regex_extract", "regex_replace":
		return compileFieldRegex(op, options)
	}
	return nil, errors.New("Unknown field transform")
}

var cssURLPattern = regexp.MustCompile(`(?i)url\(`)

func extractCSSURL(s string) any {
	start := cssURLPattern.FindStringIndex(s)
	if start == nil {
		return nil
	}
	body := strings.TrimLeftFunc(s[start[1]:], Whitespace)
	if body == "" {
		return nil
	}
	var url string
	var found bool
	if body[0] == '"' || body[0] == '\'' {
		url, _, found = strings.Cut(body[1:], body[:1])
	} else {
		url, _, found = strings.Cut(body, ")")
		url = strings.TrimFunc(url, Whitespace)
	}
	if !found || url == "" {
		return nil
	}
	return url
}

var compactNumberPattern = regexp.MustCompile(`^([+-]?(?:[0-9]{1,3}(?:,[0-9]{3})*|[0-9]+)(?:\.[0-9]+)?)[\s\v\p{Z}\x{feff}]*([KkMmBbTt千万亿])?$`)

// ParseCompactNumber accepts a finite number or a count with an optional unit.
func ParseCompactNumber(value any) (float64, bool) {
	if IsFiniteNumber(value) {
		return Number(value), true
	}
	s := fieldString(value)
	m := compactNumberPattern.FindStringSubmatch(strings.TrimFunc(s, Whitespace))
	if m == nil {
		return 0, false
	}
	n, err := strconv.ParseFloat(strings.ReplaceAll(m[1], ",", ""), 64)
	if err != nil {
		return 0, false
	}
	switch m[2] {
	case "千", "k", "K":
		n *= 1e3
	case "万":
		n *= 1e4
	case "m", "M":
		n *= 1e6
	case "亿":
		n *= 1e8
	case "b", "B":
		n *= 1e9
	case "t", "T":
		n *= 1e12
	}
	if math.IsInf(n, 0) {
		return 0, false
	}
	return n, true
}

// Intl formats the shortest decimal with half-expand rounding, including
// ties such as 1.005. Binary multiplication before rounding can lose the tie.
func formatFieldNumber(n float64, digits int, percent bool) string {
	s := strconv.FormatFloat(math.Abs(n), 'f', -1, 64)
	whole, fraction, _ := strings.Cut(s, ".")
	if percent {
		fraction += "00"
		whole = strings.TrimLeft(whole+fraction[:2], "0")
		if whole == "" {
			whole = "0"
		}
		fraction = fraction[2:]
	}
	if len(fraction) > digits {
		if fraction[digits] >= '5' {
			buf := []byte("0" + whole + fraction[:digits])
			i := len(buf) - 1
			for buf[i] == '9' {
				buf[i] = '0'
				i--
			}
			buf[i]++
			if buf[0] == '0' {
				buf = buf[1:]
			}
			whole, fraction = string(buf[:len(buf)-digits]), string(buf[len(buf)-digits:])
		} else {
			fraction = fraction[:digits]
		}
	}
	if fraction = strings.TrimRight(fraction, "0"); fraction != "" {
		whole += "." + fraction
	}
	if math.Signbit(n) {
		whole = "-" + whole
	}
	if percent {
		whole += "%"
	}
	return whole
}
