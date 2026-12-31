package server

import (
	"context"
	"fmt"
	"maps"
	"strings"
	"time"
)

// Export only needs timestamps to drive its pull-based, filtered get calls.
type historyExportPageKey struct{}

// A Widget frame inherits the placement's browser. The SDK only takes definition inputs.
type widgetFrameIDKey struct{}

func (s *Server) SDK(ctx context.Context, request Object, yield func(any) error) error {
	method := text(request["method"])
	if !callerActionScope(ctx).allowsMethod(method) {
		return fail("FORBIDDEN", "SDK method unavailable: "+method+". See client.help()")
	}
	if number(request["version"]) != 1 {
		return invalid("Unsupported SDK protocol version")
	}
	timeout := number(request["timeoutMs"])
	if request["timeoutMs"] == nil {
		timeout = 60000
	}
	if timeout < 1 || timeout > 600000 || timeout != float64(int64(timeout)) {
		return invalid("Invalid SDK timeout")
	}
	call := func(ctx context.Context, method string, params Object) (any, error) {
		ctx, cancel := context.WithTimeout(ctx, time.Duration(timeout)*time.Millisecond)
		defer cancel()
		return s.Call(ctx, method, params)
	}
	if method == "history.export" {
		pageCtx := context.WithValue(ctx, historyExportPageKey{}, true)
		query := Object{"type": "observations", "datasetId": request["datasetId"], "limit": 250}
		for _, key := range []string{"from", "to"} {
			if request[key] != nil {
				query[key] = request[key]
			}
		}
		for {
			value, err := call(pageCtx, "history.query", query)
			if err != nil {
				return err
			}
			page := object(value)
			if object(page["completeness"])["complete"] != true {
				return fmt.Errorf("History is incomplete")
			}
			dataset, ok := page["dataset"].(*Dataset)
			if !ok || dataset == nil {
				return fail("DATASET_NOT_FOUND", "History dataset not found")
			}
			if to := query["to"]; to == nil || number(to) > float64(dataset.LastObservedAt) {
				query["to"] = dataset.LastObservedAt
			}
			for _, summary := range array(page["observations"]) {
				value, err := call(ctx, "history.query", Object{"type": "get", "datasetId": request["datasetId"], "observedAt": object(summary)["observedAt"]})
				if err != nil {
					return err
				}
				result := object(value)
				if object(result["completeness"])["complete"] != true || result["observation"] == nil {
					return fmt.Errorf("History changed during export")
				}
				if err := yield(result["observation"]); err != nil {
					return err
				}
			}
			if page["hasMore"] != true {
				return nil
			}
			next := page["nextCursor"]
			if cursor := query["cursor"]; next == nil || (cursor != nil && number(next) <= number(cursor)) {
				return fmt.Errorf("History cursor did not advance")
			}
			query["cursor"] = next
		}
	}
	params := maps.Clone(request)
	delete(params, "method")
	delete(params, "version")
	delete(params, "timeoutMs")
	if callerActionScope(ctx) == widgetViewActions && (method == "widget.load" || method == "widget.readSnapshot") {
		if id, ok := params["liveWidgetId"].(string); ok && id != "" {
			ctx = context.WithValue(ctx, widgetFrameIDKey{}, id)
			delete(params, "liveWidgetId")
		}
	}
	if strings.HasPrefix(method, "plugins.") {
		input, ok := params["input"].(Object)
		if !ok || len(params) != 1 {
			return invalid("Expected Plugin input")
		}
		params = input
	}
	value, err := call(ctx, method, params)
	if err != nil {
		if failure, ok := err.(*Error); ok && failure.Code == "INVALID_PARAMS" && builtinMethods[method] != nil {
			return invalid(fmt.Sprintf("%s\nSee client.help({ path: %q, schema: true })", failure.Message, method))
		}
		return err
	}
	return yield(value)
}
