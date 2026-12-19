package server

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/MoeForge/moego/json"
	"github.com/MoeForge/moego/ojson"

	"newsnext/server/internal/feedvalue"
	"newsnext/server/internal/htmlprocessing"
)

func readJSONBody(ctx context.Context, body []byte, embedded *htmlprocessing.Extraction) ([]byte, error) {
	body = bytes.TrimPrefix(body, []byte("\xef\xbb\xbf"))
	if embedded != nil {
		data, err := htmlprocessing.Extract(ctx, string(body), *embedded)
		if err != nil {
			return nil, err
		}
		if len(data.Items) == 0 {
			return nil, fmt.Errorf("Embedded JSON element not found: %s", embedded.Items)
		}
		payload := text(data.Items[0]["json"])
		if strings.TrimFunc(payload, feedvalue.Whitespace) == "" {
			return nil, fmt.Errorf("Embedded JSON content is empty: %s", embedded.Items)
		}
		body = []byte(payload)
	}

	if !json.Valid(body) {
		if embedded != nil {
			return nil, errors.New("Invalid embedded JSON")
		}
		return nil, errors.New("Invalid JSON response")
	}
	return bytes.Trim(body, " \t\r\n"), ctx.Err()
}

// Reuse one row per nesting level across the response.
type loaderJSONRow struct {
	data  ojson.Result
	batch []ojson.Result
	text  strings.Builder
	group *loaderJSONRow
}

func (r *loaderJSONRow) set(value ojson.Result, paths []string) {
	r.data = value
	r.batch = r.batch[:0]
	if len(paths) > 0 && value.Type == ojson.JSON {
		r.batch = ojson.GetManyInto(r.batch, value.Raw, paths...)
	}
}

// Do not retain a response body through a short string in a snapshot.
// Only materialize containers explicitly returned to the caller.
func (r *loaderJSONRow) value(v ojson.Result) (any, error) {
	switch v.Type {
	case ojson.String:
		// Pack short strings together, bounding the buffer retained by any one field.
		if !utf8.ValidString(v.Str) {
			var decoded string
			err := json.Unmarshal([]byte(v.Raw), &decoded)
			return decoded, err
		}
		const chunk = 1024
		if len(v.Str) > chunk {
			return strings.Clone(v.Str), nil
		}
		if r.text.Cap()-r.text.Len() < len(v.Str) {
			r.text.Reset()
			r.text.Grow(chunk)
		}
		start := r.text.Len()
		r.text.WriteString(v.Str)
		return r.text.String()[start:], nil
	case ojson.JSON:
		var value any
		err := json.Unmarshal([]byte(v.Raw), &value)
		return value, err
	case ojson.Number:
		if !feedvalue.IsFiniteNumber(v.Num) {
			return nil, errors.New("JSON number out of range")
		}
	}
	return v.Value(), nil
}

func compileLoaderJSONSelector(expression, location string) (ojson.Selector, error) {
	if feedvalue.TextLength(expression) > 2000 {
		return ojson.Selector{}, fmt.Errorf("Invalid JSON selector at %s: selector exceeds 2000 characters", location)
	}
	q, err := ojson.Compile(expression, &ojson.SelectorOptions{
		BlockedKeys: forbiddenFeedKeys[:],
		MaxTake:     maxLoaderRows,
		MaxFields:   maxLoaderFields,
		MaxBytes:    maxLoaderBytes,
	})
	if err != nil {
		return ojson.Selector{}, fmt.Errorf("Invalid JSON selector at %s: %w", location, err)
	}
	return q, nil
}

func (c *loaderFieldCompiler) jsonColumn(q ojson.Selector) loaderSelector {
	plain := q.PlainPath()
	if plain != "" && plain != "@this" && !strings.ContainsAny(plain, "*?") {
		slot := len(c.paths)
		c.paths = append(c.paths, plain)
		return func(_ context.Context, input any) (any, error) {
			row := input.(*loaderJSONRow)
			if len(row.batch) == 0 {
				return nil, nil
			}
			return row.value(row.batch[slot])
		}
	}
	return func(ctx context.Context, input any) (any, error) {
		row := input.(*loaderJSONRow)
		return q.Project(ctx, row.data, row.value)
	}
}

// Both item lists and nested entity groups reuse one row per traversal.
func (row *loaderJSONRow) rows(ctx context.Context, input ojson.Result, q ojson.Selector, columns []string, limit int, visit func(any) error) (bool, error) {
	return q.ForEach(ctx, input, limit, func(v ojson.Result) error {
		row.set(v, columns)
		return visit(row)
	})
}

func compileLoaderJSON(loader Object, columns, metadata []string) (loaderReader, error) {
	var embedded *htmlprocessing.Extraction
	if config, ok := loader["embeddedJson"].(Object); ok {
		if strings.TrimSpace(text(config["select"])) == "" {
			return nil, fmt.Errorf("Embedded JSON requires a CSS selector")
		}
		embedded = &htmlprocessing.Extraction{
			Items: text(config["select"]), Limit: 1,
			Fields: map[string]htmlprocessing.Field{
				"json": {RawText: true, Attr: text(config["attr"])},
			},
		}
	}
	var items ojson.Selector
	if path, ok := loader["items"].(string); ok {
		var err error
		items, err = compileLoaderJSONSelector(path, "loader.items")
		if err != nil {
			return nil, err
		}
	}
	return func(ctx context.Context, body []byte, visit func(any) error) (any, bool, error) {
		body, err := readJSONBody(ctx, body, embedded)
		if err != nil {
			return nil, false, err
		}
		root := ojson.GetBytesNoCopy(body, "@this")
		row := &loaderJSONRow{}
		if visit == nil {
			row.set(root, columns)
			return row, false, nil
		}
		empty, err := row.rows(ctx, root, items, columns, 0, visit)
		if err != nil {
			return nil, false, err
		}
		row.set(root, metadata)
		return row, empty, nil
	}, nil
}
