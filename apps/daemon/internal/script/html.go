package script

import (
	"context"
	"fmt"

	"github.com/MoeForge/moejs"
	"newsnext/server/internal/htmlprocessing"
)

func htmlString(args []moejs.Value) (string, error) {
	value := moejs.Arg(args, 0)
	if !value.IsString() {
		return "", fmt.Errorf("HTML input must be a string")
	}
	return value.String(), nil
}

func stripHTMLHost(ctx context.Context) moejs.NativeFunc {
	return func(_ *moejs.Realm, _ moejs.Value, args []moejs.Value) (moejs.Value, error) {
		input, err := htmlString(args)
		if err != nil {
			return moejs.Undefined(), err
		}
		result, err := htmlprocessing.Strip(ctx, input)
		if err != nil {
			return moejs.Undefined(), err
		}
		return moejs.String(result), nil
	}
}

func markdownHTMLHost(ctx context.Context) moejs.NativeFunc {
	return func(_ *moejs.Realm, _ moejs.Value, args []moejs.Value) (moejs.Value, error) {
		input, err := htmlString(args)
		if err != nil {
			return moejs.Undefined(), err
		}
		var baseURL *string
		if value := moejs.Arg(args, 1); !value.IsUndefined() {
			if !value.IsString() {
				return moejs.Undefined(), fmt.Errorf("HTML base URL must be a string")
			}
			address := value.String()
			baseURL = &address
		}
		result, err := htmlprocessing.Markdown(ctx, input, baseURL)
		if err != nil {
			return moejs.Undefined(), err
		}
		return moejs.String(result), nil
	}
}

func extractHTMLHost(ctx context.Context, rt *moejs.Runtime) moejs.NativeFunc {
	return func(_ *moejs.Realm, _ moejs.Value, args []moejs.Value) (moejs.Value, error) {
		input, err := htmlString(args)
		if err != nil {
			return moejs.Undefined(), err
		}
		var options htmlprocessing.Extraction
		if err := rt.ToGoInto(moejs.Arg(args, 1), &options); err != nil {
			return moejs.Undefined(), err
		}
		result, err := htmlprocessing.Extract(ctx, input, options)

		if err != nil {
			return moejs.Undefined(), err
		}
		value := Object{"items": result.Items}
		if result.Metadata != nil {
			value["metadata"] = result.Metadata
		}
		return rt.FromGo(value)
	}
}

func domHTMLHost(ctx context.Context, rt *moejs.Runtime) moejs.NativeFunc {
	dom := htmlprocessing.NewDOM(ctx)
	return func(_ *moejs.Realm, _ moejs.Value, args []moejs.Value) (moejs.Value, error) {
		var request htmlprocessing.DOMRequest
		if err := rt.ToGoInto(moejs.Arg(args, 0), &request); err != nil {
			return moejs.Undefined(), err
		}
		value, err := dom.Execute(request)
		if err != nil {
			return moejs.Undefined(), err
		}
		return rt.FromGo(value)
	}
}
