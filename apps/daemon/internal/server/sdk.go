package server

import (
	"context"
	"fmt"
	"time"
)

func (s *Server) SDK(ctx context.Context, request Object, yield func(any) error) error {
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
	call := func(method string, params Object) (any, error) {
		ctx, cancel := context.WithTimeout(ctx, time.Duration(timeout)*time.Millisecond)
		defer cancel()
		return s.Call(ctx, method, params)
	}
	method := text(request["method"])
	if method == "history.export" {
		var cursor any
		to := request["to"]
		for {
			query := Object{"type": "observations", "datasetId": request["datasetId"], "limit": 250}
			if request["from"] != nil {
				query["from"] = request["from"]
			}
			if to != nil {
				query["to"] = to
			}
			if cursor != nil {
				query["cursor"] = cursor
			}
			value, err := call("history.query", query)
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
			if to == nil || number(to) > float64(dataset.LastObservedAt) {
				to = dataset.LastObservedAt
			}
			for _, summary := range array(page["observations"]) {
				value, err := call("history.query", Object{"type": "get", "datasetId": request["datasetId"], "observedAt": object(summary)["observedAt"]})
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
			if next == nil || (cursor != nil && number(next) <= number(cursor)) {
				return fmt.Errorf("History cursor did not advance")
			}
			cursor = next
		}
	}
	params := clone(request)
	delete(params, "method")
	delete(params, "version")
	delete(params, "timeoutMs")
	if method == "history.query" {
		params = object(params["query"])
	}
	if method == "liveWidgets.data" {
		method = "insights.data"
	}
	if method == "liveWidgets.readSnapshot" {
		method = "insights.readSnapshot"
	}
	if method == "plugins.execute" || method == "localActions.execute" || method == "actions.runDirectory" {
		params["timeoutMs"] = timeout
	}
	value, err := call(method, params)
	if err != nil {
		return err
	}
	return yield(value)
}
