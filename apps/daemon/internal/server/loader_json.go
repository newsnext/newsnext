package server

import (
	"bytes"
	"context"
	"fmt"
	"slices"
	"strings"

	"github.com/MoeForge/moego/json"
	"github.com/jmespath-community/go-jmespath/pkg/functions"
	"github.com/jmespath-community/go-jmespath/pkg/interpreter"
	"github.com/jmespath-community/go-jmespath/pkg/parsing"
	"github.com/jmespath-community/go-jmespath/pkg/util"

	"newsnext/server/internal/htmlprocessing"
)

// A compiled query has immutable syntax and functions. Every evaluation gets
// its own document root and bindings, also for nested info projections.
var loaderJSONFunctions = func() interpreter.FunctionCaller {
	entries := functions.GetDefaultFunctions()
	for i, entry := range entries {
		switch entry.Name {
		case "sort_by":
			// The Go implementation sorts its input in place. A sibling field
			// must still see the original array, including literal arrays.
			entries[i].Handler = func(args []any) (any, error) {
				args[0] = slices.Clone(args[0].([]any))
				return entry.Handler(args)
			}
		case "contains":
			// Interface equality panics on arrays and objects.
			entries[i].Handler = func(args []any) (any, error) {
				if elements, ok := args[0].([]any); ok {
					return slices.ContainsFunc(elements, func(value any) bool { return util.ObjsEqual(value, args[1]) }), nil
				}
				return entry.Handler(args)
			}
		}
	}
	return interpreter.NewFunctionCaller(entries...)
}()

// One expression can construct many strings before projecting a single value
// (e.g. map(&join(...), rows)). Reserve their bytes before calling the library.
type loaderJSONCalls struct{ loaderBudget }

func (calls *loaderJSONCalls) CallFunction(name string, args []any) (any, error) {
	if err := calls.ctx.Err(); err != nil {
		return nil, err
	}
	switch name {
	case "join":
		if len(args) == 2 {
			parts, _ := args[1].([]any)
			if err := calls.consume(len(parts)); err != nil {
				return nil, err
			}
			separator := text(args[0])
			for i, part := range parts {
				size := len(text(part))
				if i > 0 {
					size += len(separator)
				}
				if err := calls.reserve(size); err != nil {
					return nil, err
				}
			}
		}
	case "replace":
		if len(args) == 3 || len(args) == 4 {
			s, old, replacement := text(args[0]), text(args[1]), text(args[2])
			n := strings.Count(s, old)
			if len(args) == 4 {
				if limit, ok := util.ToPositiveInteger(args[3]); ok {
					n = min(n, limit)
				}
			}
			if n > 0 {
				extra := len(replacement) - len(old)
				if extra > 0 && n > (calls.remainingBytes-len(s))/extra {
					return nil, fmt.Errorf("JMESPath replacement exceeds 16 MiB")
				}
				if err := calls.reserve(len(s) + n*extra); err != nil {
					return nil, err
				}
			}
		}
	case "pad_left", "pad_right":
		if len(args) >= 2 {
			if width, ok := util.ToPositiveInteger(args[1]); ok {
				if err := calls.reserve(max(width, len(text(args[0])))); err != nil {
					return nil, err
				}
			}
		}
	case "to_string":
		if len(args) == 1 {
			if _, literal := args[0].(string); !literal {
				// JMESPath uses encoding/json.Marshal with HTML escaping.
				calls.escapeHTML = true
				if err := calls.value(args[0]); err != nil {
					return nil, err
				}
			}
		}
	}
	return loaderJSONFunctions.CallFunction(name, args)
}

func validateLoaderJSONNode(node parsing.ASTNode) error {
	if (node.NodeType == parsing.ASTField || node.NodeType == parsing.ASTKeyValPair) && forbiddenFeedKey(text(node.Value)) {
		return fmt.Errorf("JMESPath property %q is not allowed", node.Value)
	}
	for _, child := range node.Children {
		if err := validateLoaderJSONNode(child); err != nil {
			return err
		}
	}
	return nil
}

type loaderSelector func(context.Context, any) (any, error)

func compileLoaderJSONSelector(expression, location string) (loaderSelector, error) {
	if feedTextLength(expression) > 2000 {
		return nil, fmt.Errorf("JMESPath expression exceeds 2000 characters at %s", location)
	}
	node, err := parsing.NewParser().Parse(expression)
	if err == nil {
		err = validateLoaderJSONNode(node)
	}
	if err != nil {
		return nil, fmt.Errorf("Invalid JMESPath expression at %s: %w", location, err)
	}
	// Most fields are a single property. Avoid allocating bindings and
	// doing reflection per item in that case.
	if node.NodeType == parsing.ASTField {
		key := text(node.Value)
		return func(ctx context.Context, input any) (any, error) {
			record, _ := input.(Object)
			return record[key], ctx.Err()
		}, nil
	}
	return func(ctx context.Context, input any) (result any, err error) {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		// Some third-party functions (e.g. find_first with out-of-range
		// offsets) can panic on data-dependent arguments. Fail only this load.
		defer func() {
			if recover() != nil {
				err = fmt.Errorf("JMESPath evaluation failed at %s", location)
			}
		}()
		calls := loaderJSONCalls{newLoaderBudget(ctx)}
		return interpreter.NewInterpreter(input, &calls, nil).Execute(node, input)
	}, nil
}

func compileLoaderJSON(loader Object) (loaderReader, error) {
	var selectItems loaderSelector
	if value, ok := loader["items"].(string); ok {
		var err error
		selectItems, err = compileLoaderJSONSelector(value, "loader.items")
		if err != nil {
			return nil, err
		}
	}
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
	return func(ctx context.Context, body []byte) (any, []any, error) {
		body = bytes.TrimPrefix(body, []byte("\xef\xbb\xbf"))
		if embedded != nil {
			data, err := htmlprocessing.Extract(ctx, string(body), *embedded)
			if err != nil {
				return nil, nil, err
			}
			if len(data.Items) == 0 {
				return nil, nil, fmt.Errorf("Embedded JSON element not found: %s", embedded.Items)
			}
			payload := text(data.Items[0]["json"])
			if strings.TrimFunc(payload, feedWhitespace) == "" {
				return nil, nil, fmt.Errorf("Embedded JSON content is empty: %s", embedded.Items)
			}
			body = []byte(payload)
		}
		var root any
		if err := json.Unmarshal(body, &root); err != nil {
			if embedded != nil {
				return nil, nil, fmt.Errorf("Invalid embedded JSON: %s: %w", embedded.Items, err)
			}
			return nil, nil, err
		}
		if err := ctx.Err(); err != nil {
			return nil, nil, err
		}
		selected := root
		if selectItems != nil {
			var err error
			selected, err = selectItems(ctx, root)
			if err != nil {
				return nil, nil, err
			}
		}
		rows, _ := selected.([]any)
		return root, rows, ctx.Err()
	}, nil
}
