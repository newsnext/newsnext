package server

import (
	"context"
	"fmt"
	"maps"
	"slices"
	"strconv"
	"strings"

	"newsnext/server/internal/feedvalue"
	"newsnext/server/internal/htmlprocessing"
)

const (
	maxLoaderRows   = 100_000
	maxLoaderFields = 1_000_000
	maxLoaderBytes  = 16 << 20
)

// Compiled columns are immutable. Mutable template state and extraction limits
// belong to one response, including all nested entity collections.
type loaderScope struct {
	ctx              context.Context
	remainingFields  int
	remainingBytes   int
	requestURL       string
	params, values   Object
	variables, field Object
}

func newLoaderScope(ctx context.Context, url string, params, values Object) *loaderScope {
	return &loaderScope{
		ctx: ctx, requestURL: url, params: params, values: values,
		remainingFields: maxLoaderFields, remainingBytes: maxLoaderBytes,
	}
}

func (s *loaderScope) consumeFields(count int) error {
	if count < 0 || count > s.remainingFields {
		return fmt.Errorf("Loader projection exceeds %d fields", maxLoaderFields)
	}
	s.remainingFields -= count
	return s.ctx.Err()
}

func (s *loaderScope) reserveBytes(size int) error {
	if size < 0 || size > s.remainingBytes {
		return fmt.Errorf("Loader projection exceeds %d MiB", maxLoaderBytes>>20)
	}
	s.remainingBytes -= size
	return s.ctx.Err()
}

func (s *loaderScope) initVariables() {
	request := Object{}
	if s.requestURL != "" {
		request["url"] = s.requestURL
	}
	s.field = Object{}
	s.variables = Object{"feed": feedTemplateParams(s.params, s.values), "request": request, "field": s.field}
}

type loaderField func(*loaderScope, any) (any, error)

type loaderColumn struct {
	key      string
	read     loaderField
	required bool
}

type loaderRecord []loaderColumn

// Count projected values before marshaling. Two selectors may reference the
// same subtree; each occurrence is serialized independently.
func (s *loaderScope) value(v any) error {
	switch v := v.(type) {
	case []any:
		if err := s.consumeFields(len(v)); err != nil {
			return err
		}
		for _, child := range v {
			if err := s.value(child); err != nil {
				return err
			}
		}
		return s.reserveBytes(1 + max(1, len(v)))
	case Object:
		if err := s.consumeFields(len(v)); err != nil {
			return err
		}
		for key, child := range v {
			if err := s.value(key); err != nil {
				return err
			}
			if err := s.value(child); err != nil {
				return err
			}
		}
		return s.reserveBytes(1 + max(1, 2*len(v)))
	case string:
		if err := s.reserveBytes(len(v) + 2); err != nil {
			return err
		}
		extra := 0
		for _, ch := range v {
			switch ch {
			case '"', '\\', '\n', '\r', '\t', '\b', '\f':
				extra++
			case '\u2028', '\u2029':
				extra += 3
			default:
				if ch < 0x20 {
					extra += 5
				}
			}
		}
		if extra == 0 {
			return nil
		}
		return s.reserveBytes(extra)
	case float64:
		var buf [32]byte
		return s.reserveBytes(len(strconv.AppendFloat(buf[:0], v, 'g', -1, 64)))
	default:
		return s.reserveBytes(5)
	}
}

func (r loaderRecord) project(scope *loaderScope, row any) (Object, error) {
	if err := scope.consumeFields(len(r)); err != nil {
		return nil, err
	}
	if err := scope.reserveBytes(2 + 2*len(r)); err != nil {
		return nil, err
	}
	record := make(Object, len(r))
	for _, column := range r {
		if err := scope.value(column.key); err != nil {
			return nil, err
		}
		value, err := column.read(scope, row)
		if err != nil {
			return nil, err
		}
		if column.required && (!feedTruthy(value) || column.key == "title" && emptyLoaderTitle(value)) {
			return nil, nil
		}
		if value != feedUndefined {
			record[column.key] = value
		}
	}
	return record, nil
}

func emptyLoaderTitle(value any) bool {
	parts, list := value.([]any)
	return list && len(parts) == 0
}

type loaderFieldCompiler struct {
	paths  []string
	params Object
	html   *htmlprocessing.Fields
	item   bool
}

func (c *loaderFieldCompiler) record(fields Object, kind, path string) (loaderRecord, error) {
	columns := make(loaderRecord, 0, len(fields))
	keys := slices.Sorted(maps.Keys(fields))
	if kind == "fields" {
		// Skip malformed rows before evaluating optional templates and groups.
		keys = slices.DeleteFunc(keys, func(k string) bool { return k == "title" || k == "url" })
		keys = append([]string{"title", "url"}, keys...)
	}
	for _, key := range keys {
		if kind == "info" && forbiddenFeedKey(key) {
			return nil, fmt.Errorf("Invalid information key: %s", key)
		}
		read, err := c.column(fields[key], kind, key, path+"."+key)
		if err != nil {
			return nil, err
		}
		required := kind == "fields" && (key == "title" || key == "url")
		columns = append(columns, loaderColumn{key, read, required})
	}
	return columns, nil
}

func (c *loaderFieldCompiler) column(value any, kind, key, path string) (loaderField, error) {
	config, _ := value.(Object)
	switch kind {
	case "fields", "metadata":
		switch key {
		case "title":
			if parts, ok := value.([]any); ok {
				return c.title(parts, path)
			}
		case "info", "content", "mark", "stats":
			return c.group(config, key, path)
		}
	case "info":
		if selector, ok := config["items"].(string); ok {
			return c.entities(selector, object(config["fields"]), path)
		}
		if config["name"] != nil || config["value"] != nil {
			return c.group(config, "entity", path)
		}
	case "entity":
		if key == "hidden" {
			return func(*loaderScope, any) (any, error) { return value, nil }, nil
		}
	}
	if selector, ok := value.(string); ok {
		config = Object{"select": selector}
	} else if c.html == nil && config["select"] != nil {
		path += ".select"
	}
	optional := c.html == nil && kind == "entity" && (key == "id" || key == "url" || key == "icon")
	return c.leaf(config, path, optional, kind == "content" && key == "html")
}

func (c *loaderFieldCompiler) leaf(config Object, path string, optional, escape bool) (loaderField, error) {
	var selectValue loaderSelector
	if c.html != nil {
		selectValue = loaderHTMLColumn(c.html, config)
	} else if expression, ok := config["select"].(string); ok {
		q, err := compileLoaderJSONSelector(expression, path)
		if err != nil {
			return nil, err
		}
		selectValue = c.jsonColumn(q)
	}
	transform, err := feedvalue.CompileTransforms(config["transform"])
	if err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	var render func(Object) (string, error)
	if template := text(config["template"]); template != "" {
		slot := "field"
		if c.item && c.html == nil {
			slot = "jsonField"
		}
		render, err = compileLoaderTemplate(template, c.params, path+".template", slot, escape)
		if err != nil {
			return nil, err
		}
	}
	return func(scope *loaderScope, row any) (any, error) {
		value := row
		var err error
		if selectValue != nil {
			value, err = selectValue(scope.ctx, row)
			if err != nil {
				return nil, fmt.Errorf("%s: %w", path, err)
			}
			// An upstream entity missing its ID must not gain a shared
			// identity from a template such as "author:{{ field.value }}".
			if optional && (value == nil || value == "") {
				return feedUndefined, nil
			}
		} else if transform != nil || render == nil {
			input := row.(*loaderJSONRow)
			value, err = input.value(input.data)
			if err != nil {
				return nil, err
			}
		}
		if transform != nil {
			value, err = transform(scope.ctx, value, scope.requestURL)
			if err != nil {
				return nil, fmt.Errorf("%s: %w", path, err)
			}
			if value == nil {
				value = feedUndefined
			}
		}
		if render != nil {
			if scope.variables == nil {
				scope.initVariables()
			}
			scope.variables["item"] = row
			scope.field["value"] = value
			value, err = render(scope.variables)
			if err != nil {
				return nil, err
			}
		}
		if err := scope.value(value); err != nil {
			return nil, err
		}
		return value, nil
	}, nil
}

func (c *loaderFieldCompiler) group(fields Object, kind, path string) (loaderField, error) {
	group, err := c.record(fields, kind, path)
	if err != nil {
		return nil, err
	}
	return func(scope *loaderScope, row any) (any, error) {
		values, err := group.project(scope, row)
		if err != nil {
			return nil, err
		}
		if kind == "entity" && fields["value"] != nil && (values["value"] == nil || values["value"] == "") {
			return feedUndefined, nil
		}
		if kind == "stats" {
			for key, value := range values {
				if n, ok := loaderNumber(value); ok {
					values[key] = n
				} else {
					delete(values, key)
				}
			}
		}
		if len(values) == 0 || kind == "mark" && (values["src"] == nil || values["src"] == "") {
			return feedUndefined, nil
		}
		return values, nil
	}, nil
}

func (c *loaderFieldCompiler) title(parts []any, path string) (loaderField, error) {
	jsonItem := c.html == nil && c.item
	readers := make([]loaderField, len(parts))
	for i, part := range parts {
		read, err := c.column(part, "info", "", path+"."+strconv.Itoa(i))
		if err != nil {
			return nil, err
		}
		readers[i] = read
	}
	return func(scope *loaderScope, row any) (any, error) {
		if err := scope.consumeFields(len(readers)); err != nil {
			return nil, err
		}
		parts := make([]any, 0, len(readers))
		for _, read := range readers {
			part, err := read(scope, row)
			if err != nil {
				return nil, err
			}
			if entity, ok := part.(Object); ok {
				if feedTruthy(entity["name"]) {
					parts = append(parts, entity)
				}
			} else if part != nil && part != feedUndefined && part != "" {
				s := feedvalue.String(part)
				if jsonItem || strings.TrimFunc(s, feedvalue.Whitespace) != "" {
					parts = append(parts, s)
				}
			}
		}
		return parts, nil
	}, nil
}

func (c *loaderFieldCompiler) entities(selector string, fields Object, path string) (loaderField, error) {
	child := loaderFieldCompiler{params: c.params, item: true}
	if c.html != nil {
		child.html = &htmlprocessing.Fields{}
	}
	record, err := child.record(fields, "entity", path+".fields")
	if err != nil {
		return nil, err
	}
	if c.html != nil {
		if c.html.Groups == nil {
			c.html.Groups = make(map[string]htmlprocessing.Group)
		}
		groupKey := "group" + strconv.Itoa(len(c.html.Groups))
		c.html.Groups[groupKey] = htmlprocessing.Group{Items: selector, Fields: child.html.Fields}
		return func(scope *loaderScope, row any) (any, error) {
			rows := array(object(row)[groupKey])
			for i, child := range rows {
				entity, err := record.project(scope, child)
				if err != nil {
					return nil, err
				}
				rows[i] = entity
			}
			return rows, nil
		}, nil
	}
	selection, err := compileLoaderJSONSelector(selector, path+".items")
	if err != nil {
		return nil, err
	}
	return func(scope *loaderScope, row any) (any, error) {
		const maxEntities = 200
		entities := make([]any, 0)
		parent := row.(*loaderJSONRow)
		if parent.group == nil {
			parent.group = &loaderJSONRow{}
		}
		_, err := parent.group.rows(scope.ctx, parent.data, selection, child.paths, maxEntities, func(child any) error {
			entity, err := record.project(scope, child)
			if err != nil {
				return err
			}
			entities = append(entities, entity)
			return nil
		})
		return entities, err
	}, nil
}
