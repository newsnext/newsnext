package server

import (
	"bytes"
	"context"
	stdjson "encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/MoeForge/moego/json"
)

func TestHTTPJSONResponseEncoding(t *testing.T) {
	value := Object{"result": Object{
		"raw":    json.RawMessage(` { "title": "<来源 & Feed>" } `),
		"number": json.Number("9007199254740993"),
		"name":   "资讯 <Feed>\u2028",
	}}
	var want bytes.Buffer
	if err := stdjson.NewEncoder(&want).Encode(value); err != nil {
		t.Fatal(err)
	}

	response := httptest.NewRecorder()
	(&webServer{}).json(response, http.StatusOK, value)
	if !bytes.Equal(response.Body.Bytes(), want.Bytes()) {
		t.Fatalf("HTTP JSON = %q, want %q", response.Body.Bytes(), want.Bytes())
	}

	want.Reset()
	encoder := stdjson.NewEncoder(&want)
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode(value); err != nil {
		t.Fatal(err)
	}
	got, err := marshal(value)
	if err != nil || !bytes.Equal(got, bytes.TrimSuffix(want.Bytes(), []byte("\n"))) {
		t.Fatalf("Shared JSON = %q (%v), want %q without the final newline", got, err, want.Bytes())
	}
}

func TestHTTPJSONRequestBodyBoundaries(t *testing.T) {
	decode := func(path, body string) (Object, error) {
		t.Helper()
		request := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		return (&webServer{}).body(httptest.NewRecorder(), request)
	}
	for _, input := range []string{`{}`, "{} \n\t"} {
		if got, err := decode("/api/rpc", input); err != nil || got == nil {
			t.Fatalf("Valid body %q was rejected: %v", input, err)
		}
	}
	for _, input := range []string{`null`, `[]`, `{"x":`, `{}{}`, `{} invalid`} {
		if _, err := decode("/api/rpc", input); err == nil {
			t.Errorf("Invalid body %q was accepted", input)
		}
	}
	body := `{"value":"` + strings.Repeat("x", 2<<20) + `"}`
	var limit *http.MaxBytesError
	if _, err := decode("/api/rpc", body); !errors.As(err, &limit) || limit.Limit != 2<<20 {
		t.Fatalf("RPC request body limit was not enforced: %v", err)
	}
	if value, err := decode("/api/data/import", body); err != nil || len(text(value["value"])) != 2<<20 {
		t.Fatalf("Import rejected a body within its limit: %v", err)
	}
}

func TestPortableDataThroughHTTPContract(t *testing.T) {
	s := transferServer(t)
	s.ctx = context.Background()
	s.ready = make(chan struct{})
	close(s.ready)
	w := &webServer{app: s, enabled: true, port: 7332}
	s.desktops = make(map[string]*Peer)
	authorizeTestDesktop(s, "portable-data")
	call := func(path, method string, input Object) Object {
		t.Helper()
		request := httptest.NewRequest("POST", "http://127.0.0.1:7332"+path, bytes.NewReader(raw(Object{"method": method, "params": input})))
		request.RemoteAddr = "127.0.0.1:1234"
		request.Header.Set("Authorization", "Bearer portable-data")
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

func TestHTTPManagementRequiresDesktopSession(t *testing.T) {
	s := transferServer(t)
	s.ctx = t.Context()
	s.ready = make(chan struct{})
	close(s.ready)
	s.desktops = make(map[string]*Peer)
	authorizeTestDesktop(s, "desktop-credential")
	w := &webServer{app: s, enabled: true, port: 7332}
	request := func(path, method, origin, peer, token string, params Object) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, origin+path, bytes.NewReader(raw(Object{"method": method, "params": params})))
		req.RemoteAddr = peer
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-NewsNext-Client", "web")
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		reply := httptest.NewRecorder()
		w.ServeHTTP(reply, req)
		return reply
	}
	const lanOrigin, localOrigin = "http://192.168.0.2:7332", "http://127.0.0.1:7332"
	const lanPeer, localPeer = "192.168.0.3:1234", "127.0.0.1:1234"
	if reply := request("/api/rpc", "app.state", lanOrigin, lanPeer, "", Object{}); reply.Code != http.StatusOK {
		t.Fatalf("Board state unavailable over LAN: %d %s", reply.Code, reply.Body)
	}
	for _, endpoint := range []struct {
		path, method string
		params       Object
	}{
		{"/api/rpc", "app.exportData", nil},
		{"/api/rpc", "app.importData", nil},
		{"/api/data/import", "app.importData", nil},
		{"/api/rpc", "app.resetData", nil},
		{"/api/rpc", "app.storageUsage", nil},
		{"/api/rpc", "app.compactStorage", nil},
		{"/api/rpc", "app.storagePreview", nil},
		{"/api/rpc", "app.storageRetention", nil},
		{"/api/rpc", "app.cleanStorage", nil},
		{"/api/rpc", "app.patchSettings", nil},
		{"/api/rpc", "app.selectBrowser", nil},
		{"/api/rpc", "app.webAccess", nil},
		{"/api/rpc", "app.checkWebPort", nil},
		{"/api/rpc", "app.updateWebAccess", nil},
		{"/api/rpc", "app.action", Object{"name": "daemon.getLogs"}},
		{"/api/rpc", "app.action", Object{"name": "daemon.setLogLevel"}},
	} {
		for _, reply := range []*httptest.ResponseRecorder{
			request(endpoint.path, endpoint.method, localOrigin, localPeer, "", endpoint.params),
			request(endpoint.path, endpoint.method, lanOrigin, lanPeer, "desktop-credential", endpoint.params),
		} {
			if reply.Code != http.StatusForbidden || !strings.Contains(reply.Body.String(), "DESKTOP_SESSION_REQUIRED") {
				t.Fatalf("%s %s: expected desktop authentication, got %d %s", endpoint.path, endpoint.method, reply.Code, reply.Body)
			}
		}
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

func TestWorkspaceActionResponsesIncludeCommittedState(t *testing.T) {
	s := transferServer(t)
	s.ctx = t.Context()
	s.ready = make(chan struct{})
	close(s.ready)
	s.catalog = &catalog{}
	w := &webServer{app: s, enabled: true, port: 7332}
	s.workspace.changed = s.events.publish
	events, unsubscribe := s.Subscribe()
	defer unsubscribe()

	call := func(name string, input Object, status int, commits bool) Object {
		t.Helper()
		before := s.workspace.revision()
		params := Object{"name": name, "input": input}
		request := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:7332/api/rpc", bytes.NewReader(raw(Object{"method": "app.action", "params": params})))
		request.Header.Set("Content-Type", "application/json")
		request.Header.Set("X-NewsNext-Client", "web")
		response := httptest.NewRecorder()
		w.ServeHTTP(response, request)
		if response.Code != status {
			t.Fatalf("%s: HTTP %d: %s", name, response.Code, response.Body.String())
		}
		var frame struct {
			Result Object `json:"result"`
			State  *State `json:"state"`
		}
		if err := json.Unmarshal(response.Body.Bytes(), &frame); err != nil {
			t.Fatal(err)
		}
		if commits {
			if frame.State == nil || frame.State.Revision != before+1 || canonical(frame.State) != canonical(s.workspace.Read()) {
				t.Fatalf("%s: expected the committed Workspace at revision %d", name, before+1)
			}
			select {
			case event := <-events:
				if event.Name != "state" || canonical(event.Payload) != canonical(frame.State) {
					t.Fatalf("%s: published state differs from the mutation response: %v", name, event.Name)
				}
			default:
				t.Fatalf("%s: no committed state event", name)
			}
		} else if frame.State != nil || s.workspace.revision() != before {
			t.Fatalf("%s: unexpectedly committed a Workspace change", name)
		}
		return frame.Result
	}

	boardID := s.workspace.Read().Data.BoardOrder[0]
	created := call("board.importOpml", Object{"xml": `<opml version="2.0"><body><outline xmlUrl="https://example.test/feed"/></body></opml>`}, 200, true)
	importedBoardID := text(created["boardId"])
	cardID := s.workspace.Read().Data.Boards[importedBoardID].Now.LiveCards[0]
	call("liveCard.move", Object{"boardId": boardID, "cardId": cardID}, 200, true)
	call("liveCard.delete", Object{"cardId": cardID}, 200, true)
	call("liveCard.delete", Object{"cardId": cardID}, 400, false)
	call("board.get", Object{"boardId": boardID}, 200, false)
	widget := call("liveWidget.create", Object{"boardId": boardID, "widgetId": "fixture", "dataScope": Object{"type": "board"}, "size": Object{}}, 200, true)
	widgetID := text(widget["liveWidgetId"])
	call("liveWidget.move", Object{"boardId": importedBoardID, "liveWidgetId": widgetID}, 200, true)
	call("liveWidget.delete", Object{"liveWidgetId": widgetID}, 200, true)
	call("board.delete", Object{"boardId": importedBoardID, "deleteLiveCards": true}, 200, true)
}
