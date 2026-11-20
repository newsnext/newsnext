package server

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestHTTPJSONResponseEncoding(t *testing.T) {
	value := Object{"result": Object{
		"raw":    json.RawMessage(` { "title": "<来源 & Feed>" } `),
		"number": json.Number("9007199254740993"),
		"name":   "资讯 <Feed>\u2028",
	}}
	var want bytes.Buffer
	if err := json.NewEncoder(&want).Encode(value); err != nil {
		t.Fatal(err)
	}

	response := httptest.NewRecorder()
	(&webServer{}).json(response, http.StatusOK, value)
	if !bytes.Equal(response.Body.Bytes(), want.Bytes()) {
		t.Fatalf("HTTP JSON = %q, want %q", response.Body.Bytes(), want.Bytes())
	}
}

func TestPortableDataThroughHTTPContract(t *testing.T) {
	s := transferServer(t)
	s.ctx = context.Background()
	s.ready = make(chan struct{})
	close(s.ready)
	w := &webServer{app: s, enabled: true, port: 7332}
	call := func(path, method string, input Object) Object {
		t.Helper()
		request := httptest.NewRequest("POST", "http://127.0.0.1:7332"+path, bytes.NewReader(raw(Object{"method": method, "params": input})))
		request.Header.Set("Content-Type", "application/json")
		request.Header.Set("X-NewsNext-Client", "web")
		response := httptest.NewRecorder()
		w.ServeHTTP(response, request)
		if response.Code != 200 {
			t.Fatalf("%s: HTTP %d: %s", method, response.Code, response.Body.String())
		}
		var frame Object
		if err := json.Unmarshal(response.Body.Bytes(), &frame); err != nil {
			t.Fatal(err)
		}
		return object(frame["result"])
	}
	exported := call("/api/rpc", "app.exportData", transferInput("settings", "boards"))
	input := transferInput("settings", "boards")
	input["file"] = exported
	imported := call("/api/data/import", "app.importData", input)
	data := clone(object(exported["data"]))
	delete(data, "settings")
	if canonical(imported["data"]) != canonical(data) {
		t.Fatal("HTTP import did not preserve exported Boards")
	}
}

func TestRPCInputContractRejectsMalformedRequests(t *testing.T) {
	for _, entry := range []struct {
		method string
		input  Object
	}{
		{"app.exportData", Object{"slices": "settings"}},
		{"app.exportData", Object{"slices": []string{"settings", "settings"}}},
		{"app.importData", Object{"slices": []string{"settings"}, "file": "invalid"}},
		{"history.search", Object{"from": 20, "to": 10}},
		{"history.search", Object{"from": -1}},
		{"history.search", Object{"to": "2026-11-14"}},
		{"history.search", Object{"limit": 1.5}},
		{"history.search", Object{"cardIds": []any{"card", 1}}},
		{"widgets.data", Object{"widgetId": "test", "trigger": "unknown"}},
		{"app.state", Object{"extra": true}},
	} {
		t.Run(entry.method+string(raw(entry.input)), func(t *testing.T) {
			if err := validateRequest(entry.method, entry.input); err == nil {
				t.Fatal("Malformed request passed generated contract validation")
			}
		})
	}
	if err := validateRequest("history.search", Object{"keyword": "", "from": 1, "to": 2}); err != nil {
		t.Fatal(err)
	}
	if err := validateRequest("app.unknown", Object{}); err == nil || errorValue(err).Code != "METHOD_NOT_FOUND" {
		t.Fatalf("An unregistered method bypassed contract validation: %v", err)
	}
}

func TestSDKHistorySearchAppliesTimeRange(t *testing.T) {
	s := sdkCacheServer(t)
	s.workspace = transferServer(t).workspace
	s.catalog = &catalog{feeds: map[string]Object{}}
	params := Object{"url": "https://example.test/feed"}
	created, err := s.Action(t.Context(), "liveCard.create", Object{
		"boardId": s.workspace.Read().Data.BoardOrder[0], "feedId": rssFeedID,
		"patch": Object{"params": params},
	})
	if err != nil {
		t.Fatal(err)
	}
	card, _ := s.workspace.readCard(text(object(created)["cardId"]))
	load := Load{Params: params, FetchedAt: 100, Result: FeedResult{Feed: builtinRSSFeed(), Metadata: Object{"type": "ranking"}, Items: []json.RawMessage{}}}
	for _, timestamp := range []int64{1_800_000_000_010, 1_800_000_000_020, 1_800_000_000_030} {
		load.Result.Items = append(load.Result.Items, raw(Object{"url": "https://example.test/" + canonical(timestamp), "title": "News", "publishedAt": timestamp}))
	}
	if _, err := s.database.Retain(card.HistoryScopeID, load); err != nil {
		t.Fatal(err)
	}
	responses := 0
	err = s.SDK(t.Context(), Object{"version": 1, "method": "history.search", "from": 1_800_000_000_015, "to": 1_800_000_000_025}, func(value any) error {
		responses++
		items := array(object(value)["items"])
		if len(items) != 1 || number(object(object(items[0])["value"])["publishedAt"]) != 1_800_000_000_020 {
			t.Fatalf("Time range was not applied: %s", raw(value))
		}
		return nil
	})
	if err != nil || responses != 1 {
		t.Fatalf("SDK history search: %v, responses=%d", err, responses)
	}
}
