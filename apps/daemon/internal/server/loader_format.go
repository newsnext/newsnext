package server

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"slices"

	"newsnext/server/internal/feedvalue"
	"newsnext/server/internal/htmlprocessing"
)

// Stream items through visit, or return just the document for a single Widget.
// empty distinguishes an empty selection from an absent array.
type loaderReader func(ctx context.Context, body []byte, visit func(any) error) (document any, empty bool, err error)
type loaderSelector func(context.Context, any) (any, error)

type loaderFormat func(context.Context, []byte, string, Object) (Object, error)

func compileLoaderFormat(loader Object, baseURL string, params Object, widgetFields bool) (loaderFormat, error) {
	format := text(loader["type"])
	if format == "rss" {
		return func(ctx context.Context, body []byte, _ string, _ Object) (Object, error) {
			return readLoaderRSS(ctx, body, baseURL)
		}, nil
	}
	fields := loaderFieldCompiler{params: params, item: true}
	metadata := loaderFieldCompiler{params: params}
	var columns, header htmlprocessing.Fields
	if format == "html" {
		fields.html, metadata.html = &columns, &header
	}
	kind := "fields"
	if widgetFields {
		kind = "widget"
	}
	projectFields, err := fields.record(object(loader["fields"]), kind, "loader.fields")
	if err != nil {
		return nil, err
	}
	projectMetadata, err := metadata.record(object(loader["metadata"]), "metadata", "loader.metadata")
	if err != nil {
		return nil, err
	}
	single := widgetFields && text(loader["items"]) == ""
	var read loaderReader
	switch format {
	case "html":
		read = compileLoaderHTML(loader, columns, header, single)
	case "json":
		read, err = compileLoaderJSON(loader, fields.paths, metadata.paths)
		if err != nil {
			return nil, err
		}
	default:
		return nil, fmt.Errorf("Unknown loader format: %s", format)
	}
	sorted, allowEmpty := boolean(loader["sortByTimestamp"]), boolean(loader["allowEmpty"])
	return func(ctx context.Context, body []byte, requestURL string, values Object) (Object, error) {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		scope := newLoaderScope(ctx, requestURL, params, values)
		if single {
			document, _, err := read(ctx, body, nil)
			if err != nil {
				return nil, err
			}
			return projectFields.project(scope, document)
		}
		urls := sourceURLs{base: baseURL}
		items := make([]any, 0, 32)
		count := 0
		document, empty, err := read(ctx, body, func(row any) error {
			count++
			if count > maxLoaderRows {
				return fmt.Errorf("Loader selection exceeds %d rows", maxLoaderRows)
			}
			item, err := projectFields.project(scope, row)
			if err != nil {
				return err
			}
			if !widgetFields {
				if item == nil {
					return nil
				}
				prepareLoaderItem(item)
				if err := urls.complete(item); err != nil {
					return err
				}
			}
			items = append(items, item)
			return nil
		})
		if err != nil {
			return nil, err
		}
		result := Object{"items": items}
		if allowEmpty && empty {
			result["allowEmpty"] = true
		}
		if sorted {
			slices.SortStableFunc(items, compareLoaderTimestamp)
		}
		if len(projectMetadata) > 0 {
			meta, err := projectMetadata.project(scope, document)
			if err != nil {
				return nil, err
			}
			prepareLoaderMetadata(meta)
			if err := urls.complete(meta); err != nil {
				return nil, err
			}
			if len(meta) > 0 {
				result["metadata"] = meta
			}
		}
		return result, ctx.Err()
	}, nil
}

func loaderNumber(value any) (float64, bool) {
	if value == nil || value == "" {
		return 0, false
	}
	n := feedvalue.ToNumber(value)
	return n, feedvalue.IsFiniteNumber(n)
}

func prepareLoaderItem(item Object) {
	if _, list := item["title"].([]any); !list {
		item["title"] = []any{feedvalue.String(item["title"])}
	}
	if _, literal := item["url"].(string); !literal {
		item["url"] = feedvalue.String(item["url"])
	}
	if value := item["id"]; value != nil && value != "" {
		item["id"] = feedvalue.String(value)
	} else {
		delete(item, "id")
	}
	if timestamp, ok := loaderNumber(item["publishedAt"]); ok {
		item["publishedAt"] = timestamp
	} else {
		delete(item, "publishedAt")
	}
}

func compareLoaderTimestamp(left, right any) int {
	a, b := left.(Object)["publishedAt"], right.(Object)["publishedAt"]
	// Missing dates follow even zero or pre-epoch dates.
	if a == nil && b != nil {
		return 1
	}
	if b == nil && a != nil {
		return -1
	}
	return cmp.Compare(number(b), number(a))
}

func prepareLoaderMetadata(meta Object) {
	for key, value := range meta {
		if value == nil || value == "" {
			delete(meta, key)
			continue
		}
		switch key {
		case "title":
			if parts, ok := value.([]any); !ok {
				meta[key] = []any{feedvalue.String(value)}
			} else if len(parts) == 0 {
				delete(meta, key)
			}
		case "info":
		default:
			meta[key] = feedvalue.String(value)
		}
	}
}

func parseLoaderRSS(ctx context.Context, body []byte) (Object, error) {
	value, err := parseRSS(ctx, body)
	if err != nil {
		return nil, err
	}
	if len(body) != 0 && value == nil {
		return nil, errors.New("Cannot parse RSS data")
	}
	result := object(value)
	if len(array(result["items"])) == 0 {
		return nil, errors.New("Cannot fetch RSS data")
	}
	return result, nil
}

func readLoaderRSS(ctx context.Context, body []byte, baseURL string) (Object, error) {
	result, err := parseLoaderRSS(ctx, body)
	if err != nil {
		return nil, err
	}
	urls := sourceURLs{base: baseURL}
	for _, item := range array(result["items"]) {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if err := urls.complete(object(item)); err != nil {
			return nil, err
		}
	}
	if err := urls.complete(object(result["metadata"])); err != nil {
		return nil, err
	}
	return result, nil
}
