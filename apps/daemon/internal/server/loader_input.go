package server

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	whatwg "github.com/nationallibraryofnorway/whatwg-url/url"
	"golang.org/x/text/encoding/unicode"

	"newsnext/server/internal/feedvalue"
)

type loaderInput = func(context.Context, Object, func(*http.Request) (*http.Response, error), *loaderCommands) ([]byte, string, error)

func compileLoaderInput(loader Object, baseURL string, params Object) (loaderInput, error) {
	if argv := array(loader["exec"]); len(argv) > 0 {
		command := text(argv[0])
		args, err := compileInputValue(argv[1:], params, "loader.exec", false, 0)
		if err != nil {
			return nil, err
		}
		return func(ctx context.Context, values Object, _ func(*http.Request) (*http.Response, error), commands *loaderCommands) ([]byte, string, error) {
			rendered, err := args(Object{"feed": Object{"params": values}}, nil)
			if err != nil {
				return nil, "", err
			}
			output, err := commands.execute(ctx, command, array(rendered))
			if err != nil {
				return nil, "", err
			}
			if output.exitCode != 0 {
				return nil, "", fmt.Errorf("%s exited with code %d", command, output.exitCode)
			}
			return output.stdout, "", nil
		}, nil
	}

	address, err := compileLoaderURL(loader, baseURL, params, "loader")
	if err != nil {
		return nil, err
	}
	options := map[string]inputValue{}
	for key, value := range object(loader["fetchOptions"]) {
		if err := requestOptionBudget(key).check(value, 0); err != nil {
			return nil, fmt.Errorf("Invalid source template at loader.fetchOptions.%s: %w", key, err)
		}
		options[key], err = compileInputValue(value, params, "loader.fetchOptions."+key, key == "json", 0)
		if err != nil {
			return nil, err
		}
	}
	return func(ctx context.Context, values Object, fetch func(*http.Request) (*http.Response, error), _ *loaderCommands) ([]byte, string, error) {
		scope := Object{"feed": Object{"params": values}}
		url, err := address(scope)
		if err != nil {
			return nil, "", err
		}
		rendered := make(Object, len(options))
		for key, render := range options {
			rendered[key], err = render(scope, requestOptionBudget(key))
			if err != nil {
				return nil, "", err
			}
		}
		body, err := fetchLoaderInput(ctx, url, rendered, fetch)
		return body, url, err
	}, nil
}

func isInputTemplate(s string) bool {
	return strings.Contains(s, "{{") || strings.Contains(s, "{%")
}

// Only known URLs and methods can be checked against network rules at catalog time.
func staticLoaderRequest(loader Object, baseURL string) (string, string, error) {
	url := text(loader["url"])
	method := text(object(loader["fetchOptions"])["method"])
	if url == "" || isInputTemplate(url) || isInputTemplate(method) {
		return "", "", nil
	}
	for _, value := range object(loader["query"]) {
		if !isInputTemplate(text(value)) {
			continue
		}
		// Adding '?' can preserve trailing whitespace in the route.
		path, _, _ := strings.Cut(url, "#")
		path, _, _ = strings.Cut(path, "?")
		if last, _ := utf8.DecodeLastRuneInString(path); feedvalue.Whitespace(last) {
			return "", "", nil
		}
		loader = Object{"url": url}
		break
	}
	address, err := compileLoaderURL(loader, baseURL, nil, "loader")
	if err != nil {
		return "", "", err
	}
	resolved, err := address(nil)
	if method == "" {
		method = http.MethodGet
	}
	return resolved, strings.ToUpper(method), err
}

func compileLoaderURL(loader Object, baseURL string, params Object, location string) (func(Object) (string, error), error) {
	address, err := compileLoaderTemplate(text(loader["url"]), params, location+".url", "request", false)
	if err != nil {
		return nil, err
	}
	query := object(loader["query"])
	if len(query) > 10000 {
		return nil, errors.New("Request query cannot exceed 10000 parameters")
	}
	keys := stringArray(loader["queryKeys"])
	if len(keys) != len(query) {
		keys = slices.Sorted(maps.Keys(query))
	}
	values := make([]inputValue, len(keys))
	dynamic := isInputTemplate(text(loader["url"]))
	for i, key := range keys {
		dynamic = dynamic || isInputTemplate(text(query[key]))
		values[i], err = compileInputValue(query[key], params, location+".query."+key, false, 0)
		if err != nil {
			return nil, err
		}
	}
	render := func(scope Object) (string, error) {
		raw, err := address(scope)
		if err != nil {
			return "", err
		}
		if strings.TrimFunc(raw, feedvalue.Whitespace) == "" {
			return "", fmt.Errorf("Failed to render source template at %s.url: Request URL is missing", location)
		}
		if len(keys) > 0 {
			path, fragment, hasFragment := strings.Cut(raw, "#")
			path, search, _ := strings.Cut(path, "?")
			search, err = renderLoaderQuery(search, scope, keys, values)
			if err != nil {
				return "", err
			}
			raw = path
			if search != "" {
				raw += "?" + search
			}
			if hasFragment {
				raw += "#" + fragment
			}
		}
		resolved, err := resolveSourceURL(raw, baseURL)
		if err != nil {
			return "", fmt.Errorf("Failed to render source template at %s.url: %w", location, err)
		}
		target, err := whatwg.Parse(resolved)
		if err != nil {
			return "", fmt.Errorf("Failed to render source template at %s.url: Invalid URL", location)
		}
		return target.Href(false), nil
	}
	if dynamic {
		return render, nil
	}
	// A literal URL, including its query, is constant for this revision.
	url, err := render(nil)
	if err != nil {
		return nil, err
	}
	return func(Object) (string, error) { return url, nil }, nil
}

// SearchParams.Set reserializes the whole URL per key. Merge first, retaining
// the first position of a replaced key and every occurrence of untouched keys.
func renderLoaderQuery(search string, scope Object, keys []string, values []inputValue) (string, error) {
	const limit = 100000
	updates := make(map[string]string, len(keys))
	size := 0
	for i, key := range keys {
		item, err := values[i](scope, nil)
		if err != nil {
			return "", err
		}
		value := ""
		if item != nil {
			value = feedvalue.String(item)
		}
		size += len(key) + len(value)
		if size > limit {
			return "", errors.New("Request query cannot exceed 100000 bytes")
		}
		updates[key] = value
	}
	encode := func(s string) string {
		return strings.ReplaceAll(whatwg.PercentEncode(s, whatwg.FormPercentEncodeSet), "%20", "+")
	}
	result := make(whatwg.Query, 0, len(keys))
	add := func(key, value string) {
		result = append(result, whatwg.QueryParameter{Name: encode(key), Value: encode(value), HasEquals: true})
	}
	if search != "" {
		decoder := unicode.UTF8.NewDecoder()
		decode := func(s string) string {
			value, _ := decoder.String(whatwg.PercentDecode(strings.ReplaceAll(s, "+", " ")))
			return value
		}
		for _, pair := range whatwg.ParseQuery(strings.TrimPrefix(search, "?")) {
			if pair.Name == "" && !pair.HasEquals {
				continue
			}
			key := decode(pair.Name)
			if value, ok := updates[key]; !ok {
				add(key, decode(pair.Value))
			} else if value != "" {
				add(key, value)
				updates[key] = ""
			}
		}
	}
	for _, key := range keys {
		if value := updates[key]; value != "" {
			add(key, value)
		}
	}
	if query := result.String(); len(query) <= limit {
		return query, nil
	}
	return "", errors.New("Request query cannot exceed 100000 bytes")
}

type inputValue func(Object, *inputBudget) (any, error)

// JSON preserves the types of whole expressions. All other interpolations,
// including headers, query parameters and command arguments, render as text.
func compileInputValue(value any, params Object, location string, typed bool, depth int) (inputValue, error) {
	switch v := value.(type) {
	case string:
		if !isInputTemplate(v) {
			break
		}
		parts, err := bindFeedTemplate(v, params, location, "request")
		if err != nil {
			return nil, err
		}
		if typed && len(parts) == 1 && parts[0].expression != nil {
			expr := parts[0].expression
			return func(scope Object, budget *inputBudget) (any, error) {
				result, err := expr.evaluate(scope)
				if err != nil {
					return nil, fmt.Errorf("Failed to render source template at %s: %w in %s at offset %d", location, err, expr.source, expr.offset)
				}
				if result == feedUndefined {
					return nil, fmt.Errorf("Failed to render source template at %s: JSON request value is missing", location)
				}
				return result, budget.check(result, depth)
			}, nil
		}
		return func(scope Object, budget *inputBudget) (any, error) {
			result, err := renderFeedTemplate(parts, scope, location, false)
			if err != nil {
				return nil, err
			}
			return result, budget.check(result, depth)
		}, nil
	case Object:
		fields := make(map[string]inputValue, len(v))
		for key, child := range v {
			render, err := compileInputValue(child, params, location+"."+key, typed, depth+1)
			if err != nil {
				return nil, err
			}
			fields[key] = render
		}
		return func(scope Object, budget *inputBudget) (any, error) {
			if err := budget.check(nil, depth); err != nil {
				return nil, err
			}
			result := make(Object, len(fields))
			for key, render := range fields {
				if budget != nil {
					budget.size += feedvalue.TextLength(key)
				}
				item, err := render(scope, budget)
				if err != nil {
					return nil, err
				}
				result[key] = item
			}
			return result, nil
		}, nil
	case []any:
		items := make([]inputValue, len(v))
		for i, child := range v {
			render, err := compileInputValue(child, params, location+"."+strconv.Itoa(i), typed, depth+1)
			if err != nil {
				return nil, err
			}
			items[i] = render
		}
		return func(scope Object, budget *inputBudget) (any, error) {
			if err := budget.check(nil, depth); err != nil {
				return nil, err
			}
			result := make([]any, len(items))
			for i, render := range items {
				item, err := render(scope, budget)
				if err != nil {
					return nil, err
				}
				result[i] = item
			}
			return result, nil
		}, nil
	}
	return func(_ Object, budget *inputBudget) (any, error) { return value, budget.check(value, depth) }, nil
}

// Charge each rendered leaf before allocating the next one. Whole JSON
// expressions can supply nested parameter values, so check those recursively.
type inputBudget struct {
	headers     bool
	nodes, size int
}

func requestOptionBudget(key string) *inputBudget {
	if key == "json" || key == "headers" {
		return &inputBudget{headers: key == "headers"}
	}
	return nil
}

func (b *inputBudget) check(value any, depth int) error {
	if b == nil {
		return nil
	}
	b.nodes++
	if depth > 16 || b.nodes > 10000 {
		if b.headers {
			return errors.New("Too many request headers")
		}
		return errors.New("Template JSON exceeds nesting or value limits")
	}
	switch v := value.(type) {
	case []any:
		for _, child := range v {
			if err := b.check(child, depth+1); err != nil {
				return err
			}
		}
	case Object:
		for key, child := range v {
			b.size += feedvalue.TextLength(key)
			if err := b.check(child, depth+1); err != nil {
				return err
			}
		}
	case string:
		if b.headers {
			b.size += len(v)
		} else {
			b.size += feedvalue.TextLength(v)
		}
	case nil, bool, int, int64, float64:
	default:
		return errors.New("Invalid template JSON value")
	}
	if b.size > 100000 {
		if b.headers {
			return errors.New("Request headers cannot exceed 100000 bytes")
		}
		return errors.New("Template JSON cannot exceed 100000 characters")
	}
	return nil
}
