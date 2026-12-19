package server

import (
	"context"
	"fmt"
	"math"
	"strings"

	"github.com/dlclark/regexp2/v2"
	whatwg "github.com/nationallibraryofnorway/whatwg-url/url"

	"newsnext/server/internal/feedvalue"
)

var feedUndefined = feedvalue.Undefined{}

func feedTruthy(value any) bool {
	switch value := value.(type) {
	case feedvalue.Undefined, nil:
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

func parseFeedParam(ctx context.Context, param Object, value any) (any, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if _, missing := value.(feedvalue.Undefined); value == nil || missing {
		var ok bool
		value, ok = param["default"]
		if !ok {
			value = feedUndefined
		}
	}
	if input, ok := value.(string); ok {
		value = strings.TrimFunc(input, feedvalue.Whitespace)
	} else if inputs, ok := value.([]any); ok {
		trimmed := append([]any{}, inputs...)
		for index, input := range inputs {
			if input, ok := input.(string); ok {
				trimmed[index] = strings.TrimFunc(input, feedvalue.Whitespace)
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
	if param["type"] != "switch" && !feedvalue.StringConvertible(value) {
		return nil, fmt.Errorf("Cannot convert object to primitive value")
	}
	switch param["type"] {
	case "number":
		value = feedvalue.ToNumber(value)
		numeric := value.(float64)
		if math.IsNaN(numeric) || math.IsInf(numeric, 0) {
			return failure(": expected a number")
		}
		if minimum, ok := param["min"]; ok && numeric < number(minimum) {
			return failure(": expected a number >= " + feedvalue.String(minimum))
		}
		if maximum, ok := param["max"]; ok && numeric > number(maximum) {
			return failure(": expected a number <= " + feedvalue.String(maximum))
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
				values = append(values, feedvalue.String(input))
			}
		} else {
			for _, input := range strings.Split(feedvalue.String(value), ",") {
				if input = strings.TrimFunc(input, feedvalue.Whitespace); input != "" {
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
		value = feedvalue.String(value)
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
		regex, err = feedvalue.CompileRegex(pattern)
		if err != nil {
			return nil, err
		}
	}
	values, ok := value.([]any)
	if !ok {
		values = []any{value}
	}
	for _, input := range values {
		text := feedvalue.String(input)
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
			matches, err := feedvalue.MatchRegex(ctx, regex, text)
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
			if err != nil || !matches {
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
