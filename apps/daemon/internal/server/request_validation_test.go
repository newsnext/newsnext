package server

import (
	"bytes"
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
	decode := func(body string) (Object, error) {
		t.Helper()
		request := httptest.NewRequest(http.MethodPost, "/api/rpc", strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		return (&webServer{}).body(httptest.NewRecorder(), request)
	}
	for _, input := range []string{`{}`, "{} \n\t"} {
		if got, err := decode(input); err != nil || got == nil {
			t.Fatalf("Valid body %q was rejected: %v", input, err)
		}
	}
	for _, input := range []string{`null`, `[]`, `{"x":`, `{}{}`, `{} invalid`} {
		if _, err := decode(input); err == nil {
			t.Errorf("Invalid body %q was accepted", input)
		}
	}
	body := `{"value":"` + strings.Repeat("x", 2<<20) + `"}`
	var limit *http.MaxBytesError
	if _, err := decode(body); !errors.As(err, &limit) || limit.Limit != 2<<20 {
		t.Fatalf("RPC request body limit was not enforced: %v", err)
	}
}

func TestHTTPManagementRequiresDesktopSession(t *testing.T) {
	s := workspaceTestServer(t)
	s.ctx = t.Context()
	s.ready = make(chan struct{})
	close(s.ready)
	s.desktops = make(map[string]*Peer)
	authorizeTestDesktop(s, "desktop-credential")
	w := &webServer{app: s, enabled: true, port: 7332}
	request := func(method, origin, peer, token string, params Object) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, origin+"/api/rpc", bytes.NewReader(raw(Object{"method": method, "params": params})))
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
	if reply := request("app.state", lanOrigin, lanPeer, "", Object{}); reply.Code != http.StatusOK {
		t.Fatalf("Board state unavailable over LAN: %d %s", reply.Code, reply.Body)
	}
	for _, method := range []string{"feed.debug", "feed.inspect"} {
		if requiresDesktopRPC(method, Object{"feedId": "example:feed"}) {
			t.Fatal("Registered Feed access should be available without a desktop session")
		}
	}
	preview := Object{"feedId": t.TempDir() + ":feed"}
	for _, endpoint := range []struct {
		method string
		params Object
	}{
		{"app.resetData", nil},
		{"app.storageUsage", nil},
		{"app.storagePreview", nil},
		{"app.storageRetention", nil},
		{"app.cleanStorage", nil},
		{"app.patchSettings", nil},
		{"app.selectBrowser", nil},
		{"app.webAccess", nil},
		{"app.updateProxy", nil},
		{"app.checkWebPort", nil},
		{"app.updateWebAccess", nil},
		{"feed.debug", preview},
		{"widget.debug", Object{"widgetId": t.TempDir()}},
		{"feed.inspect", preview},
	} {
		for _, reply := range []*httptest.ResponseRecorder{
			request(endpoint.method, localOrigin, localPeer, "", endpoint.params),
			request(endpoint.method, lanOrigin, lanPeer, "desktop-credential", endpoint.params),
		} {
			if reply.Code != http.StatusForbidden || !strings.Contains(reply.Body.String(), "DESKTOP_SESSION_REQUIRED") {
				t.Fatalf("%s: expected desktop authentication, got %d %s", endpoint.method, reply.Code, reply.Body)
			}
		}
	}
}

func TestRPCInputContractRejectsMalformedRequests(t *testing.T) {
	for _, entry := range []struct {
		method string
		input  Object
	}{
		{"feed.debug", Object{"sourceId": "example", "source": Object{}, "feedId": "feed"}},
		{"feed.inspect", Object{"sourceId": "example", "source": Object{}, "feedId": "feed"}},
		{"feed.debug", Object{"feedId": "example:feed", "debug": true}},
		{"feed.debug", Object{"sourcePath": "/tmp/example", "feedId": "feed"}},
		{"feed.inspect", Object{"sourcePath": "/tmp/example", "feedId": "feed"}},
		{"status", Object{"extra": true}},
		{"stop", Object{"extra": true}},
		{"javascript.eval", Object{"script": "1", "timeoutMs": 0}},
		{"javascript.eval", Object{"script": "1", "timeoutMs": 600001}},
		{"history.search", Object{"from": 20, "to": 10}},
		{"history.search", Object{"from": -1}},
		{"history.search", Object{"to": "2026-11-14"}},
		{"history.search", Object{"limit": 1.5}},
		{"history.search", Object{"limit": 0}},
		{"history.search", Object{"limit": 251}},
		{"history.search", Object{"cardIds": []any{"card", 1}}},
		{"widget.load", Object{"widgetId": "test", "trigger": "unknown"}},
		{"widget.debug", Object{"widgetId": "test", "debug": true}},
		{"widget.debug", Object{"liveWidgetId": "instance"}},
		{"widget.load", Object{"widgetId": "test", "liveWidgetId": "instance"}},
		{"widget.readSnapshot", Object{"widgetId": "test", "liveWidgetId": "instance"}},
		{"app.state", Object{"extra": true}},
	} {
		t.Run(entry.method+string(raw(entry.input)), func(t *testing.T) {
			if _, err := validateRequest(entry.method, entry.input); err == nil {
				t.Fatal("Malformed request passed generated contract validation")
			}
		})
	}
	if _, err := validateRequest("history.search", Object{"keyword": "", "from": 1, "to": 2}); err != nil {
		t.Fatal(err)
	}
	if _, err := validateRequest("app.unknown", Object{}); err == nil || errorValue(err).Code != "METHOD_NOT_FOUND" {
		t.Fatalf("An unregistered method bypassed contract validation: %v", err)
	}
}

func TestSDKHistorySearchAppliesTimeRange(t *testing.T) {
	s := sdkCacheServer(t)
	s.workspace = workspaceTestServer(t).workspace
	s.catalog = &catalog{feeds: map[string]Object{}}
	params := Object{"url": "https://example.test/feed"}
	created, err := s.dispatch(t.Context(), "liveCard.create", Object{
		"boardId": s.workspace.Read().Data.BoardOrder[0], "feedId": rssFeedID,
		"params": params,
	})
	if err != nil {
		t.Fatal(err)
	}
	card, _ := s.workspace.readCard(text(object(created)["id"]))
	load := Load{Params: params, FetchedAt: 100, Result: FeedResult{Feed: builtinRSSFeed(), Metadata: Object{"type": "ranking"}, Items: []json.RawMessage{}}}
	for _, timestamp := range []int64{1_800_000_000_010, 1_800_000_000_020, 1_800_000_000_030} {
		load.Result.Items = append(load.Result.Items, raw(Object{"url": "https://example.test/" + canonical(timestamp), "title": "News", "publishedAt": timestamp}))
	}
	if _, err := s.database.Retain(card.HistoryScopeID, load); err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"cardIds", "boardIds"} {
		empty, err := s.widgetCall(t.Context(), Object{"version": 1, "method": "history.search", key: []any{}})
		if err != nil || canonical(empty) != `[{"hasMore":false,"items":[]}]` {
			t.Fatalf("Empty %s selection returned %v: %v", key, empty, err)
		}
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
	s := workspaceTestServer(t)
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
		params := input
		request := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:7332/api/rpc", bytes.NewReader(raw(Object{"method": name, "params": params})))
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
	importedBoardID := text(created["id"])
	cardID := s.workspace.Read().Data.Boards[importedBoardID].Now.LiveCards[0]
	call("liveCard.move", Object{"targetBoardId": boardID, "cardId": cardID}, 200, true)
	call("liveCard.delete", Object{"cardId": cardID}, 200, true)
	call("liveCard.delete", Object{"cardId": cardID}, 400, false)
	call("board.get", Object{"boardId": boardID}, 200, false)
	widget := call("liveWidget.create", Object{"boardId": boardID, "widgetId": "fixture"}, 200, true)
	widgetID := text(widget["id"])
	call("liveWidget.move", Object{"targetBoardId": importedBoardID, "liveWidgetId": widgetID}, 200, true)
	call("liveWidget.delete", Object{"liveWidgetId": widgetID}, 200, true)
	call("board.delete", Object{"boardId": importedBoardID, "deleteContents": true}, 200, true)
}
