package server

import (
	"context"
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/MoeForge/moego/ojson"

	"newsnext/server/internal/feedvalue"
)

type feedTemplateValue struct {
	literal any
	root    string
	keys    []feedTemplateValue
}

type feedTemplateExpression struct {
	values   []feedTemplateValue
	fallback string
	encoded  bool
	source   string
	offset   int
}

var feedTemplatePaths = map[string][]string{
	"radarParams":   {"radar.path", "radar.query"},
	"radarMetadata": {"feed.params", "feed.paramLabels", "radar.page", "radar.path", "radar.query"},
	"metadata":      {"feed.params", "feed.paramLabels"},
	"request":       {"feed.params"},
	"field":         {"feed.params", "feed.paramLabels", "request.url", "field.value"},
	"jsonField":     {"item", "feed.params", "feed.paramLabels", "request.url", "field.value"},
}

type feedTemplateParser struct {
	paths    []string
	source   string
	position int
}

type feedTemplatePart struct {
	text       string
	expression *feedTemplateExpression
}

var feedTemplates = struct {
	sync.Mutex
	entries map[string][]feedTemplatePart
}{entries: map[string][]feedTemplatePart{}}

var forbiddenFeedKeys = [...]string{"__proto__", "prototype", "constructor"}

func forbiddenFeedKey(key string) bool {
	return slices.Contains(forbiddenFeedKeys[:], key)
}

func feedTemplateParams(params, values Object) Object {
	labels := Object{}
	for key, definition := range params {
		param := object(definition)
		if param["type"] != "select" {
			continue
		}
		for _, entry := range array(param["values"]) {
			option := object(entry)
			if option["value"] == values[key] {
				labels[key] = option["label"]
				break
			}
		}
	}
	return Object{"params": values, "paramLabels": labels}
}

func (p *feedTemplateParser) consume(token string) bool {
	for p.position < len(p.source) {
		character, size := utf8.DecodeRuneInString(p.source[p.position:])
		if !feedvalue.Whitespace(character) {
			break
		}
		p.position += size
	}
	if !strings.HasPrefix(p.source[p.position:], token) {
		return false
	}
	p.position += len(token)
	return true
}

func (p *feedTemplateParser) expect(token string) error {
	if !p.consume(token) {
		return fmt.Errorf("Expected %q at %d", token, feedvalue.TextLength(p.source[:p.position]))
	}
	return nil
}

func feedIdentifierPrefix(source string) string {
	for i, c := range source {
		if c != '_' && !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || i > 0 && c >= '0' && c <= '9') {
			return source[:i]
		}
	}
	return source
}

func (p *feedTemplateParser) identifier() (string, error) {
	p.consume("")
	identifier := feedIdentifierPrefix(p.source[p.position:])
	if identifier == "" {
		return "", fmt.Errorf("Expected template value at %d", feedvalue.TextLength(p.source[:p.position]))
	}
	p.position += len(identifier)
	if forbiddenFeedKey(identifier) {
		return "", fmt.Errorf("Template property %q is not allowed", identifier)
	}
	return identifier, nil
}

func (p *feedTemplateParser) value(depth int) (feedTemplateValue, error) {
	if depth > 16 {
		return feedTemplateValue{}, fmt.Errorf("Template path nesting cannot exceed 16 levels")
	}
	p.consume("")
	if p.position < len(p.source) && (p.source[p.position] == '\'' || p.source[p.position] == '"') {
		quote := p.source[p.position]
		p.position++
		var value strings.Builder
		for p.position < len(p.source) {
			character := p.source[p.position]
			p.position++
			if character == quote {
				return feedTemplateValue{literal: value.String()}, nil
			}
			if character != '\\' {
				value.WriteByte(character)
				continue
			}
			if p.position == len(p.source) {
				return feedTemplateValue{}, fmt.Errorf("Invalid template string escape")
			}
			escaped := p.source[p.position]
			p.position++
			switch escaped {
			case 'n':
				value.WriteByte('\n')
			case 'r':
				value.WriteByte('\r')
			case 't':
				value.WriteByte('\t')
			case '\\', '\'', '"':
				value.WriteByte(escaped)
			default:
				return feedTemplateValue{}, fmt.Errorf("Invalid template string escape")
			}
		}
		return feedTemplateValue{}, fmt.Errorf("Unclosed template string")
	}
	start := p.position
	if p.position < len(p.source) && p.source[p.position] == '-' {
		p.position++
	}
	digits := p.position
	for p.position < len(p.source) && p.source[p.position] >= '0' && p.source[p.position] <= '9' {
		p.position++
	}
	if p.position > digits {
		if p.position+1 < len(p.source) && p.source[p.position] == '.' && p.source[p.position+1] >= '0' && p.source[p.position+1] <= '9' {
			p.position++
			for p.position < len(p.source) && p.source[p.position] >= '0' && p.source[p.position] <= '9' {
				p.position++
			}
		}
		value, err := strconv.ParseFloat(p.source[start:p.position], 64)
		if err != nil || math.IsInf(value, 0) {
			return feedTemplateValue{}, fmt.Errorf("Template numbers must be finite")
		}
		if math.Trunc(value) == value && math.Abs(value) > 9007199254740991 {
			return feedTemplateValue{}, fmt.Errorf("Unsafe template integer; quote opaque IDs as strings")
		}
		return feedTemplateValue{literal: value}, nil
	}
	p.position = start
	root, err := p.identifier()
	if err != nil {
		return feedTemplateValue{}, err
	}
	switch root {
	case "true", "false":
		return feedTemplateValue{literal: root == "true"}, nil
	case "null":
		return feedTemplateValue{}, nil
	}
	value := feedTemplateValue{root: root}
	for {
		var key feedTemplateValue
		if p.consume(".") {
			key.literal, err = p.identifier()
		} else if p.consume("[") {
			key, err = p.value(depth + 1)
			if err == nil {
				err = p.expect("]")
			}
		} else {
			break
		}
		if err != nil {
			return feedTemplateValue{}, err
		}
		value.keys = append(value.keys, key)
		if len(value.keys) > 16 {
			return feedTemplateValue{}, fmt.Errorf("Template paths cannot exceed 16 segments")
		}
	}
	prefix := []string{root}
	for _, key := range value.keys {
		if key.root != "" {
			break
		}
		name, err := feedTemplateKey(key.literal)
		if err != nil {
			return feedTemplateValue{}, err
		}
		prefix = append(prefix, name)
	}
	for _, path := range p.paths {
		root, key, nested := strings.Cut(path, ".")
		if root == prefix[0] && (!nested || len(prefix) > 1 && prefix[1] == key) {
			return value, nil
		}
	}
	return feedTemplateValue{}, fmt.Errorf("Template path %q is not available; expected one of: %s", strings.Join(prefix, "."), strings.Join(p.paths, ", "))
}

func (p *feedTemplateParser) expression(start int) (feedTemplateExpression, error) {
	value, err := p.value(0)
	expression := feedTemplateExpression{values: []feedTemplateValue{value}, offset: feedvalue.TextLength(p.source[:start])}
	if err != nil {
		return expression, err
	}
	for {
		operator := ""
		if p.consume("??") {
			operator = "??"
		} else if p.consume("||") {
			operator = "||"
		} else {
			break
		}
		if expression.fallback != "" && expression.fallback != operator {
			return expression, fmt.Errorf("Cannot mix ?? and || in one template expression")
		}
		expression.fallback = operator
		value, err = p.value(0)
		if err != nil {
			return expression, err
		}
		expression.values = append(expression.values, value)
	}
	if p.consume("|") {
		filter, err := p.identifier()
		if err != nil {
			return expression, err
		}
		if filter == "raw" {
			return expression, fmt.Errorf("The raw filter is not allowed")
		}
		if filter != "url_path" && filter != "url_query" {
			return expression, fmt.Errorf("Unknown template filter %q", filter)
		}
		expression.encoded = true
	}
	if err := p.expect("}}"); err != nil {
		return expression, err
	}
	expression.source = p.source[start:p.position]
	return expression, nil
}

func feedTemplateKey(value any) (string, error) {
	switch value.(type) {
	case string, float64:
	default:
		return "", fmt.Errorf("Template property keys must be strings or numbers")
	}
	key := feedvalue.String(value)
	if forbiddenFeedKey(key) {
		return "", fmt.Errorf("Template property %q is not allowed", key)
	}
	return key, nil
}

func templateArrayIndex(key string) (int, bool) {
	index, err := strconv.Atoi(key)
	return index, err == nil && index >= 0 && strconv.Itoa(index) == key
}

// Resolve dynamic item keys literally, like ordinary template properties.
func jsonProperty(input ojson.Result, key string) ojson.Result {
	if input.IsArray() {
		if key == "length" {
			return input.Get("#")
		}
		if _, ok := templateArrayIndex(key); !ok {
			return ojson.Result{}
		}
	} else if !input.IsObject() {
		return ojson.Result{}
	}
	return input.Get(ojson.Escape(key))
}

func (v feedTemplateValue) lookup(scope Object) (any, error) {
	if v.root == "" {
		return v.literal, nil
	}
	current, found := scope[v.root]
	if !found {
		return feedUndefined, nil
	}
	var selected ojson.Result
	for _, key := range v.keys {
		value, err := key.lookup(scope)
		if err != nil {
			return nil, err
		}
		if _, missing := value.(feedvalue.Undefined); value == nil || missing {
			return feedUndefined, nil
		}
		property, err := feedTemplateKey(value)
		if err != nil {
			return nil, err
		}
		switch record := current.(type) {
		case *loaderJSONRow:
			// Keep nested properties as views until the final key.
			if !selected.Exists() {
				selected = record.data
			}
			selected = jsonProperty(selected, property)
			if !selected.Exists() {
				return feedUndefined, nil
			}
		case map[string]any:
			var found bool
			current, found = record[property]
			if !found {
				return feedUndefined, nil
			}
		case []any:
			if property == "length" {
				current = float64(len(record))
			} else if index, ok := templateArrayIndex(property); ok && index < len(record) {
				current = record[index]
			} else {
				return feedUndefined, nil
			}
		default:
			return feedUndefined, nil
		}
	}
	if row, ok := current.(*loaderJSONRow); ok {
		if selected.Exists() {
			return row.value(selected)
		}
		return row.value(row.data)
	}
	return current, nil
}

func (e feedTemplateExpression) evaluate(scope Object) (any, error) {
	var value any
	for _, candidate := range e.values {
		var err error
		value, err = candidate.lookup(scope)
		if err != nil {
			return "", err
		}
		_, missing := value.(feedvalue.Undefined)
		if (e.fallback == "||" && feedTruthy(value)) || (e.fallback != "||" && value != nil && !missing) {
			break
		}
	}
	if _, missing := value.(feedvalue.Undefined); value == nil || missing || !e.encoded {
		return value, nil
	}
	text, err := templateText(value)
	if err != nil {
		return nil, err
	}
	return encodeFeedURLComponent(text), nil
}

func templateText(value any) (string, error) {
	switch value.(type) {
	case nil, feedvalue.Undefined:
		return "", nil
	case string, float64, int, int64, bool:
	default:
		return "", fmt.Errorf("Template output must be a string, number, or boolean")
	}
	text := feedvalue.String(value)
	if feedvalue.TextLength(text) > 100000 {
		return "", fmt.Errorf("Template output cannot exceed 100000 characters")
	}
	return text, nil
}

func compileNativeFeedTemplate(template, slot string) ([]feedTemplatePart, error) {
	key := slot + "\x00" + template
	feedTemplates.Lock()
	parts, found := feedTemplates.entries[key]
	feedTemplates.Unlock()
	if found {
		return parts, nil
	}
	if feedvalue.TextLength(template) > 10000 {
		return nil, fmt.Errorf("Template cannot exceed 10000 characters")
	}
	if strings.Contains(template, "{%") {
		return nil, fmt.Errorf("Template tags are not allowed; use interpolation or TypeScript")
	}
	for cursor := 0; cursor < len(template); {
		offset := strings.Index(template[cursor:], "{{")
		if offset < 0 {
			parts = append(parts, feedTemplatePart{text: template[cursor:]})
			break
		}
		start := cursor + offset
		if start > cursor {
			parts = append(parts, feedTemplatePart{text: template[cursor:start]})
		}
		parser := feedTemplateParser{source: template, position: start + 2, paths: feedTemplatePaths[slot]}
		expression, err := parser.expression(start)
		if err != nil {
			return nil, err
		}
		parts = append(parts, feedTemplatePart{expression: &expression})
		cursor = parser.position
	}
	feedTemplates.Lock()
	if len(feedTemplates.entries) >= 256 {
		for key := range feedTemplates.entries {
			delete(feedTemplates.entries, key)
			break
		}
	}
	feedTemplates.entries[key] = parts
	feedTemplates.Unlock()
	return parts, nil
}

func (v feedTemplateValue) validateParams(params Object) error {
	for _, key := range v.keys {
		if err := key.validateParams(params); err != nil {
			return err
		}
	}
	if v.root != "feed" || len(v.keys) < 2 || v.keys[1].root != "" {
		return nil
	}
	name, err := feedTemplateKey(v.keys[1].literal)
	if err != nil {
		return err
	}
	param := object(params[name])
	if len(param) == 0 {
		return fmt.Errorf("Feed parameter %q is not declared", name)
	}
	if v.keys[0].literal == "paramLabels" && param["type"] != "select" {
		return fmt.Errorf("Feed parameter %q has no select label", name)
	}
	return nil
}

func bindFeedTemplate(template string, params Object, location, slot string) ([]feedTemplatePart, error) {
	parts, err := compileNativeFeedTemplate(template, slot)
	if err != nil {
		return nil, fmt.Errorf("Invalid source template at %s: %w", location, err)
	}
	if params != nil {
		for _, part := range parts {
			if part.expression == nil {
				continue
			}
			for _, value := range part.expression.values {
				if err := value.validateParams(params); err != nil {
					return nil, fmt.Errorf("Invalid source template at %s: %w", location, err)
				}
			}
		}
	}
	return parts, nil
}

// Match the SDK's XML entity escaping only for interpolated HTML values.
func escapeFeedHTML(value string) string {
	var out strings.Builder
	for _, r := range value {
		switch r {
		case '&':
			out.WriteString("&amp;")
		case '<':
			out.WriteString("&lt;")
		case '>':
			out.WriteString("&gt;")
		case '"':
			out.WriteString("&quot;")
		case '\'':
			out.WriteString("&apos;")
		default:
			if r < 128 {
				out.WriteRune(r)
			} else {
				out.WriteString("&#" + strconv.Itoa(int(r)) + ";")
			}
		}
	}
	return out.String()
}

func compileLoaderTemplate(template string, params Object, location, slot string, html bool) (func(Object) (string, error), error) {
	parts, err := bindFeedTemplate(template, params, location, slot)
	if err != nil {
		return nil, err
	}
	return func(scope Object) (string, error) {
		return renderFeedTemplate(parts, scope, location, html)
	}, nil
}

func renderFeedTemplate(parts []feedTemplatePart, scope Object, location string, html bool) (string, error) {
	var output strings.Builder
	length := 0
	for _, part := range parts {
		text := part.text
		if expression := part.expression; expression != nil {
			value, err := expression.evaluate(scope)
			if err == nil {
				text, err = templateText(value)
			}
			if err != nil {
				return "", fmt.Errorf("Failed to render source template at %s: %w in %s at offset %d", location, err, expression.source, expression.offset)
			}
			if html {
				text = escapeFeedHTML(text)
			}
		}
		length += feedvalue.TextLength(text)
		if length > 100000 {
			return "", fmt.Errorf("Failed to render source template at %s: Template output cannot exceed 100000 characters", location)
		}
		output.WriteString(text)
	}
	return output.String(), nil
}

func renderFeedMetadataValue(ctx context.Context, value any, scope, params Object, location string) (any, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	switch value := value.(type) {
	case string:
		if strings.Contains(value, "{{") || strings.Contains(value, "{%") {
			parts, err := bindFeedTemplate(value, params, location, "metadata")
			if err != nil {
				return nil, err
			}
			return renderFeedTemplate(parts, scope, location, false)
		}
	case []any:
		result := make([]any, len(value))
		for index, child := range value {
			rendered, err := renderFeedMetadataValue(ctx, child, scope, params, fmt.Sprintf("%s.%d", location, index))
			if err != nil {
				return nil, err
			}
			result[index] = rendered
		}
		return result, nil
	case map[string]any:
		result := Object{}
		for key, child := range value {
			rendered, err := renderFeedMetadataValue(ctx, child, scope, params, location+"."+key)
			if err != nil {
				return nil, err
			}
			result[key] = rendered
		}
		return result, nil
	}
	return value, nil
}
