package server

import (
	"context"
	"fmt"
	"maps"
	"slices"
	"strings"

	"github.com/MoeForge/moego/regexp"

	"newsnext/server/internal/feedvalue"
)

type radarMetadata struct {
	queries []radarPageQuery
	fields  loaderRecord
}

type radarPageQuery struct {
	key   string
	query Object
}

// Match the extension's getRadarPageQueryKey. The browser receives traversal
// objects in the same sorted key order used by the daemon's JSON encoder.
func radarPageQueryKey(query Object) string {
	value := func(key string) any {
		if v := query[key]; v != nil {
			return v
		}
		return ""
	}
	return canonical([]any{
		value("select"), value("scope"), value("traverse"), value("attr"),
		value("content"), value("brSeparator"), boolean(query["all"]), value("separator"),
	})
}

func compileRadarMetadata(metadata, params Object, location string) (*radarMetadata, error) {
	if kind, ok := metadata["type"].(string); ok && !isInputTemplate(kind) && kind != "list" && kind != "ranking" {
		return nil, fmt.Errorf(`%s.type must be "list" or "ranking"`, location)
	}
	m := &radarMetadata{}
	fields, err := m.record(metadata, params, location, "metadata")
	if err != nil {
		return nil, err
	}
	m.fields = fields
	return m, nil
}

func (m *radarMetadata) render(ctx context.Context, scope, selections Object, pageURL, baseURL string) (Object, error) {
	projection := newLoaderScope(ctx, pageURL, nil, nil)
	projection.variables = scope
	values, err := m.fields.project(projection, selections)
	if err != nil {
		return nil, err
	}
	urls := sourceURLs{base: baseURL}
	if err := urls.complete(values); err != nil {
		return nil, err
	}
	return values, nil
}

// The expanded Feed schema owns the shape of each record. Only title and
// information entries contain nested fields. HTML query objects are leaves.
func (m *radarMetadata) record(fields, params Object, path, kind string) (loaderRecord, error) {
	var columns loaderRecord
	for _, key := range slices.Sorted(maps.Keys(fields)) {
		if forbiddenFeedKey(key) {
			return nil, fmt.Errorf("Invalid information key: %s", key)
		}
		value, location := fields[key], path+"."+key
		var read loaderField
		var err error
		switch {
		case kind == "metadata" && key == "title":
			read, err = m.title(value, params, location)
		case kind == "metadata" && key == "info":
			read, err = m.group(object(value), params, location, "info")
		case kind == "info":
			read, err = m.entry(value, params, location)
		case kind == "entity" && key == "hidden":
			continue
		default:
			read, err = m.leaf(value, params, location)
		}
		if err != nil {
			return nil, err
		}
		columns = append(columns, loaderColumn{key: key, read: read})
	}
	return columns, nil
}

func (m *radarMetadata) group(fields, params Object, path, kind string) (loaderField, error) {
	columns, err := m.record(fields, params, path, kind)
	if err != nil {
		return nil, err
	}
	return func(s *loaderScope, row any) (any, error) {
		values, err := columns.project(s, row)
		if err != nil || len(values) == 0 || kind == "entity" && fields["name"] != nil && !feedTruthy(values["name"]) {
			return feedUndefined, err
		}
		if hidden, ok := fields["hidden"].(bool); ok {
			values["hidden"] = hidden
		}
		return values, nil
	}, nil
}

func (m *radarMetadata) entry(value any, params Object, path string) (loaderField, error) {
	if fields, ok := value.(Object); ok && (fields["name"] != nil || fields["value"] != nil) {
		return m.group(fields, params, path, "entity")
	}
	return m.leaf(value, params, path)
}

func (m *radarMetadata) title(value any, params Object, path string) (loaderField, error) {
	parts, list := value.([]any)
	if !list {
		parts = []any{value}
	}
	readers := make([]loaderField, len(parts))
	for i, part := range parts {
		location := path
		if list {
			location = fmt.Sprintf("%s.%d", path, i)
		}
		read, err := m.entry(part, params, location)
		if err != nil {
			return nil, err
		}
		readers[i] = read
	}
	return func(s *loaderScope, row any) (any, error) {
		if err := s.consumeFields(len(readers)); err != nil {
			return nil, err
		}
		var title []any
		for i, read := range readers {
			part, err := read(s, row)
			if err != nil {
				return nil, err
			}
			if _, ok := part.(string); ok || feedTruthy(object(part)["name"]) {
				title = append(title, part)
			} else if i == 0 {
				// A variant label alone must not replace the default Feed title.
				return feedUndefined, nil
			}
		}
		return title, nil
	}, nil
}

var radarAttribute = regexp.MustCompile(`^[\w:.-]+$`)

// Keep browser-specific limits here. CSS is evaluated by the extension.
func validateRadarQuery(query Object, path string) error {
	if value := query["select"]; value != nil {
		selectors, list := value.([]any)
		if !list {
			selectors = []any{value}
		}
		if len(selectors) == 0 || slices.ContainsFunc(selectors, func(value any) bool {
			selector, ok := value.(string)
			return !ok || feedvalue.TextLength(selector) > 500
		}) {
			return fmt.Errorf("%s.select has an invalid CSS selector", path)
		}
	}
	if attr, ok := query["attr"].(string); ok && (len(attr) > 100 || !radarAttribute.MatchString(attr)) {
		return fmt.Errorf("%s.attr has an invalid attribute name", path)
	}
	if value := query["traverse"]; value != nil {
		steps, list := value.([]any)
		if !list {
			steps = []any{value}
		}
		for _, step := range steps {
			if feedvalue.TextLength(text(object(step)["selector"])) > 500 {
				return fmt.Errorf("%s.traverse has an invalid traversal", path)
			}
		}
	}
	return nil
}

func (m *radarMetadata) leaf(value any, params Object, path string) (loaderField, error) {
	var key string
	var transform feedvalue.Transform
	var render func(Object) (string, error)
	var err error
	switch field := value.(type) {
	case string:
		render, err = compileLoaderTemplate(field, params, path, "radarMetadata", false)
	case Object:
		if err := validateRadarQuery(field, path); err != nil {
			return nil, err
		}
		query := maps.Clone(field)
		delete(query, "template")
		delete(query, "transform")
		key = radarPageQueryKey(query)
		m.queries = append(m.queries, radarPageQuery{key: key, query: query})
		transform, err = feedvalue.CompileTransforms(field["transform"])
		if err != nil {
			return nil, fmt.Errorf("%s.transform: %w", path, err)
		}
		if template, ok := field["template"].(string); !ok && field["template"] != nil {
			return nil, fmt.Errorf("%s.template must be a string", path)
		} else if template != "" {
			render, err = compileLoaderTemplate(template, params, path+".template", "field", false)
		}
	default:
		return nil, fmt.Errorf("%s must be a template or an HTML field object", path)
	}
	if err != nil {
		return nil, err
	}
	return func(s *loaderScope, row any) (any, error) {
		var result any
		var err error
		scope := s.variables
		if key != "" {
			result = text(object(row)[key])
			if transform != nil {
				result, err = transform(s.ctx, result, s.requestURL)
				if err != nil {
					return nil, fmt.Errorf("%s: %w", path, err)
				}
			}
			if render != nil {
				scope = Object{"feed": scope["feed"], "field": Object{"value": result}, "request": Object{"url": s.requestURL}}
			}
		}
		if render != nil {
			result, err = render(scope)
			if err != nil {
				return nil, err
			}
		}
		if result == nil || strings.TrimFunc(feedvalue.String(result), feedvalue.Whitespace) == "" {
			return feedUndefined, nil
		}
		return result, s.value(result)
	}, nil
}
