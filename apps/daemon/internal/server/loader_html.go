package server

import (
	"bytes"
	"context"
	"fmt"
	"strconv"
	"unicode/utf8"

	"golang.org/x/net/html/charset"

	"newsnext/server/internal/htmlprocessing"
)

// HTML extracts all selectors in one traversal before running the same
// transforms and templates as JSON. Each leaf gets a private column key.
func loaderHTMLColumn(fields *htmlprocessing.Fields, config Object) loaderSelector {
	if fields.Fields == nil {
		fields.Fields = make(map[string]htmlprocessing.Field)
	}
	key := strconv.Itoa(len(fields.Fields))
	field := htmlprocessing.Field{
		Select: config["select"], Scope: text(config["scope"]), Traverse: config["traverse"],
		Attr: text(config["attr"]), Content: text(config["content"]),
		All: boolean(config["all"]), Separator: text(config["separator"]),
	}
	if separator, ok := config["brSeparator"].(string); ok {
		field.BrSeparator = &separator
	}
	fields.Fields[key] = field
	return func(_ context.Context, input any) (any, error) {
		row, _ := input.(Object)
		value, ok := row[key]
		if !ok {
			return feedUndefined, nil
		}
		return value, nil
	}
}

func compileLoaderHTML(loader Object, columns, metadata htmlprocessing.Fields, single bool) loaderReader {
	decode := compileHTMLDecoder(text(loader["decoding"]))
	options := htmlprocessing.Extraction{Items: text(loader["items"]), Fields: columns.Fields, Groups: columns.Groups}
	if single {
		options = htmlprocessing.Extraction{Metadata: &columns}
	} else if len(metadata.Fields)+len(metadata.Groups) > 0 {
		options.Metadata = &metadata
	}
	return func(ctx context.Context, body []byte, visit func(any) error) (any, bool, error) {
		html, err := decode(body)
		if err != nil {
			return nil, false, err
		}
		data, err := htmlprocessing.Extract(ctx, html, options)
		if err != nil {
			return nil, false, err
		}
		if visit != nil {
			for _, row := range data.Items {
				if err := visit(row); err != nil {
					return nil, false, err
				}
			}
		}
		return data.Metadata, len(data.Items) == 0, nil
	}
}

// Resolve the HTML encoding once per loader. Valid UTF-8 needs no transcode.
func compileHTMLDecoder(label string) func([]byte) (string, error) {
	if label == "" {
		label = "utf-8"
	}
	encoding, name := charset.Lookup(label)
	return func(data []byte) (string, error) {
		if encoding == nil {
			return "", fmt.Errorf("Unsupported text encoding %q", label)
		}
		if name != "utf-8" || !utf8.Valid(data) {
			decoded, err := encoding.NewDecoder().Bytes(data)
			if err != nil {
				return "", err
			}
			data = decoded
		}
		// TextDecoder strips one leading BOM only for Unicode encodings.
		if name == "utf-8" || name == "utf-16le" || name == "utf-16be" {
			data = bytes.TrimPrefix(data, []byte{0xef, 0xbb, 0xbf})
		}
		return string(data), nil
	}
}
