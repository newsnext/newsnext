package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
	"github.com/coder/websocket"
)

type testCardSocket struct {
	t    testing.TB
	ctx  context.Context
	conn *websocket.Conn
}

func newCardSocketTest(t *testing.T) (*Server, context.Context) {
	t.Helper()
	t.Setenv("NEWSNEXT_WEB_HOST", "127.0.0.1")
	s := browserTestApp(t)
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	t.Cleanup(cancel)
	return s, ctx
}

func openCardSocket(t testing.TB, ctx context.Context, s *Server) testCardSocket {
	t.Helper()
	conn, _, err := websocket.Dial(ctx, s.URL()+"/api/live", &websocket.DialOptions{
		HTTPHeader:      http.Header{"Origin": {s.URL()}},
		CompressionMode: websocket.CompressionNoContextTakeover,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.CloseNow() })
	conn.SetReadLimit(4 << 20)
	client := testCardSocket{t, ctx, conn}
	if frame := client.read(); frame["name"] != "state" || canonical(frame["payload"]) != canonical(s.workspace.Read()) {
		t.Fatal("first frame must contain the current Workspace")
	}
	return client
}

func (c testCardSocket) read() Object {
	c.t.Helper()
	kind, data, err := c.conn.Read(c.ctx)
	if err != nil {
		c.t.Fatal(err)
	}
	var frame Object
	if kind != websocket.MessageText || json.Unmarshal(data, &frame) != nil || frame == nil {
		c.t.Fatalf("unexpected frame: %s", data)
	}
	return frame
}

func (c testCardSocket) send(frame Object) {
	c.t.Helper()
	if err := c.conn.Write(c.ctx, websocket.MessageText, raw(frame)); err != nil {
		c.t.Fatal(err)
	}
}

func socketCall(method string, params Object) Object {
	return Object{"type": "call", "id": id(), "method": method, "params": params}
}

func socketAction(name string, input Object) Object {
	return socketCall(name, input)
}

func (c testCardSocket) call(name, cardID, knownItems string) Object {
	c.t.Helper()
	request := socketAction(name, Object{"cardId": cardID})
	if knownItems != "" {
		request["knownItems"] = knownItems
	}
	c.send(request)
	reply := c.read()
	if reply["id"] != request["id"] || object(reply["result"])["id"] != cardID || reply["error"] != nil {
		c.t.Fatalf("expected reply to %s, got %s", name, raw(reply))
	}
	return reply
}

func (c testCardSocket) batch(input Object) []any {
	c.t.Helper()
	c.send(input)
	reply := c.read()
	result, ok := reply["result"].([]any)
	if !ok || len(reply) != 2 || reply["id"] != input["id"] {
		c.t.Fatalf("expected an array reply to %s, got %s", input["method"], raw(reply))
	}
	return result
}

func (c testCardSocket) expectClosed() {
	c.t.Helper()
	for {
		_, data, err := c.conn.Read(c.ctx)
		if err != nil {
			if c.ctx.Err() != nil {
				c.t.Fatal("socket did not close before test deadline")
			}
			return
		}
		var event Event
		if json.Unmarshal(data, &event) != nil || event.Name != "daemon.statusChanged" {
			c.t.Fatalf("expected closed socket, got %s", data)
		}
	}
}

func TestCardSocketRequiresSameOriginAndEnabledWeb(t *testing.T) {
	s, ctx := newCardSocketTest(t)
	authorizeTestDesktop(s, "native")
	reject := func(headers http.Header) {
		t.Helper()
		conn, response, err := websocket.Dial(ctx, s.URL()+"/api/live", &websocket.DialOptions{HTTPHeader: headers})
		if conn != nil {
			conn.CloseNow()
		}
		if err == nil || response == nil || response.StatusCode != http.StatusForbidden {
			t.Fatalf("expected HTTP 403 for %v, got %v", headers, err)
		}
	}
	reject(nil)
	reject(http.Header{"Origin": {s.URL(), s.URL()}})
	reject(http.Header{"Authorization": {"Bearer native"}})
	for _, origin := range []string{"null", "https://web.newsnext.app", "http://localhost:39999", s.URL() + "/"} {
		reject(http.Header{"Origin": {origin}})
	}
	client := openCardSocket(t, ctx, s)
	if _, err := s.Call(ctx, "app.updateWebAccess", Object{"enabled": false, "lanAccess": false}); err != nil {
		t.Fatal(err)
	}
	client.expectClosed()
	reject(http.Header{"Origin": {s.URL()}})
}

func socketIDs(count int) []string {
	ids := make([]string, count)
	for i := range ids {
		ids[i] = strconv.Itoa(i)
	}
	return ids
}

func TestCardSocketRejectsInvalidFrames(t *testing.T) {
	s, ctx := newCardSocketTest(t)
	cards := socketIDs(1025)
	badHash := socketAction("liveCard.readSnapshot", Object{"cardId": id()})
	badHash["knownItems"] = "invalid"
	for _, frame := range []Object{
		{"type": "watch", "cardIds": cards},
		socketCall("app.markItemRead", Object{"feedId": rssFeedID, "itemId": "post"}),
		socketCall("actions.execute", Object{"name": "liveCard.load", "input": Object{"cardId": id()}}),
		socketCall("app.readItems", Object{"feedId": rssFeedID, "itemIds": cards[:maxReadItemBatch+1]}),
		socketAction("liveCard.readSummaries", Object{"cardIds": cards}),
		socketAction("liveCard.readSummaries", Object{"cardIds": []string{"same", "same"}}),
		socketAction("liveCard.readSnapshot", Object{"cardId": ""}),
		socketAction("liveCard.delete", Object{"cardId": id()}),
		socketAction("liveCard.load", Object{"cardId": id(), "extra": true}),
		badHash,
		{"type": "cancel", "id": "short"},
	} {
		client := openCardSocket(t, ctx, s)
		client.send(frame)
		client.expectClosed()
	}
}

func TestCardSocketBatchReads(t *testing.T) {
	s, ctx := newCardSocketTest(t)
	ids := socketIDs(1024)
	for feedID, itemID := range map[string]string{"source:first": ids[0], "source:second": ids[maxReadItemBatch-1]} {
		if _, err := s.Call(ctx, "app.markItemRead", Object{"feedId": feedID, "itemId": itemID}); err != nil {
			t.Fatal(err)
		}
	}
	client := openCardSocket(t, ctx, s)
	// Schema-valid input can still fail domain validation. Report the error
	// to that caller and keep the socket usable for subsequent reads.
	request := socketCall("app.readItems", Object{"feedId": "source:first", "itemIds": []string{" "}})
	client.send(request)
	if reply := client.read(); len(reply) != 2 || reply["id"] != request["id"] || object(reply["error"])["code"] != "INVALID_PARAMS" {
		t.Fatalf("invalid item ID did not produce a query error: %s", raw(reply))
	}
	for feedID, want := range map[string][]string{"source:first": {ids[0]}, "source:second": {ids[maxReadItemBatch-1]}, "source:unread": {}} {
		got := client.batch(socketCall("app.readItems", Object{"feedId": feedID, "itemIds": ids[:maxReadItemBatch]}))
		if canonical(got) != canonical(want) {
			t.Fatalf("read status crossed Feed boundaries for %s: got %v, want %v", feedID, got, want)
		}
	}
	if got := client.batch(socketAction("liveCard.readSummaries", Object{"cardIds": ids})); len(got) != 0 {
		t.Fatalf("unknown cards should have no summaries: %v", got)
	}
}

func socketRSSCard(t *testing.T, s *Server, handler http.HandlerFunc) string {
	t.Helper()
	upstream := httptest.NewServer(handler)
	t.Cleanup(upstream.Close)
	boardID := s.workspace.Read().Data.BoardOrder[0]
	if _, err := s.dispatch(t.Context(), "board.update", Object{"boardId": boardID, "autoCollection": Object{"enabled": false, "intervalMs": 60000}}); err != nil {
		t.Fatal(err)
	}
	created, err := s.dispatch(t.Context(), "liveCard.create", Object{"boardId": boardID, "feedId": rssFeedID, "params": Object{"url": upstream.URL}})
	if err != nil {
		t.Fatal(err)
	}
	return text(object(created)["id"])
}

const socketRSS = `<rss><channel><title>Example</title><item><title>Post</title><link>https://example.test/post</link></item></channel></rss>`

func TestCardSocketSnapshotWhileLoadingAndCancel(t *testing.T) {
	s, ctx := newCardSocketTest(t)
	started := make(chan context.Context, 1)
	var seeded atomic.Bool
	cardID := socketRSSCard(t, s, func(w http.ResponseWriter, r *http.Request) {
		if !seeded.Swap(true) {
			w.Write([]byte(socketRSS))
			return
		}
		started <- r.Context()
		select {
		case <-r.Context().Done():
		case <-ctx.Done():
		}
	})
	client := openCardSocket(t, ctx, s)
	if empty := client.call("liveCard.readSnapshot", cardID, ""); object(empty["result"])["content"] != nil || empty["itemsHash"] != nil {
		t.Fatal("unexpected initial snapshot", empty)
	}
	seed := client.call("liveCard.load", cardID, "")
	if _, err := s.Call(ctx, "app.invalidateFeedRequests", Object{}); err != nil {
		t.Fatal(err)
	}
	load := socketAction("liveCard.load", Object{"cardId": cardID})
	client.send(load)
	var upstream context.Context
	select {
	case upstream = <-started:
	case <-ctx.Done():
		t.Fatal("feed request did not start")
	}
	// All three reads must finish while the refresh is still blocked.
	snapshot := client.call("liveCard.readSnapshot", cardID, "")
	if upstream.Err() != nil || canonical(object(snapshot["result"])["content"]) != canonical(object(seed["result"])["content"]) {
		t.Fatal("snapshot did not retain the saved content during refresh")
	}
	summaries := client.batch(socketAction("liveCard.readSummaries", Object{"cardIds": []string{cardID}}))
	if len(summaries) != 1 || object(summaries[0])["id"] != cardID {
		t.Fatalf("missing summary during refresh: %v", summaries)
	}
	if _, present := object(summaries[0])["content"]; present {
		t.Fatal("summary included full card content")
	}
	read := client.batch(socketCall("app.readItems", Object{"feedId": rssFeedID, "itemIds": []string{"https://example.test/post"}}))
	if len(read) != 0 || upstream.Err() != nil {
		t.Fatal("read status query did not finish independently of refresh")
	}
	client.send(Object{"type": "cancel", "id": load["id"]})
	if frame := client.read(); frame["id"] != load["id"] || object(frame["error"])["code"] != "ABORTED" || frame["itemsHash"] != nil {
		t.Fatal("wrong cancellation response", frame)
	}
	select {
	case <-upstream.Done():
	case <-ctx.Done():
		t.Fatal("cancellation did not reach the RSS server")
	}
	client.call("liveCard.readSnapshot", cardID, "")
}

func TestCardSocketWatchSummaryAndEcho(t *testing.T) {
	s, ctx := newCardSocketTest(t)
	cardID := socketRSSCard(t, s, func(w http.ResponseWriter, _ *http.Request) { w.Write([]byte(socketRSS)) })
	caller, peer := openCardSocket(t, ctx, s), openCardSocket(t, ctx, s)
	sse, _ := openApplicationStream(t, ctx, s, nil)
	watch := func(client testCardSocket, ids []string) {
		t.Helper()
		client.send(Object{"type": "watch", "cardIds": ids})
		// The response confirms processing of the preceding watch frame.
		client.call("liveCard.readSnapshot", cardID, "")
	}
	check := func(client testCardSocket, state Object, full bool) {
		t.Helper()
		want := Event{Name: "liveCard.changed", Payload: Object{"cardId": cardID, "state": state}}
		if !full {
			summary := clone(state)
			delete(summary, "content")
			delete(summary, "refreshed")
			want = Event{Name: "liveCard.summary", Payload: summary}
		}
		if frame := client.read(); canonical(frame) != canonical(want) {
			t.Fatalf("expected %s, got %s", raw(want), raw(frame))
		}
	}
	watch(caller, []string{cardID})
	loaded := caller.call("liveCard.load", cardID, "")
	check(peer, object(loaded["result"]), false)
	if event := sse("liveCard.changed", "liveCard.summary"); canonical(object(event.Payload)["state"]) != canonical(loaded["result"]) {
		t.Fatal("SSE peer did not receive the complete card loaded over WebSocket")
	}
	watch(peer, []string{cardID})
	watch(caller, []string{})
	// Eliding items on this client's response must not alter a peer's event.
	compact := caller.call("liveCard.load", cardID, text(loaded["itemsHash"]))
	state := object(compact["result"])
	content := object(state["content"])
	if object(loaded["result"])["refreshed"] != true || state["refreshed"] != false {
		t.Fatal("wrong refresh status on first or cached load", loaded, compact)
	}
	if _, present := content["items"]; present {
		t.Fatal("repeated load sent unchanged items")
	}
	content["items"] = object(object(loaded["result"])["content"])["items"]
	check(peer, state, true)
	_, background, err := s.refreshCard(ctx, cardID)
	if err != nil {
		t.Fatal(err)
	}
	check(caller, jsonValue(background), false)
	check(peer, jsonValue(background), true)
}

func TestCardSocketKnownItemsPreservesPresentation(t *testing.T) {
	s, ctx := newCardSocketTest(t)
	var changed atomic.Bool
	cardID := socketRSSCard(t, s, func(w http.ResponseWriter, _ *http.Request) {
		body := socketRSS
		if changed.Load() {
			body = strings.ReplaceAll(body, "Post", "Updated")
		}
		w.Write([]byte(body))
	})
	client := openCardSocket(t, ctx, s)
	first := client.call("liveCard.load", cardID, "")
	hash := text(first["itemsHash"])
	if len(hash) != 64 || len(array(object(object(first["result"])["content"])["items"])) != 1 {
		t.Fatal("expected a full load with an items hash", first)
	}
	mismatch := client.call("liveCard.readSnapshot", cardID, strings.Repeat("0", 64))
	want := object(mismatch["result"])
	if mismatch["itemsHash"] != hash || canonical(want["content"]) != canonical(object(first["result"])["content"]) {
		t.Fatal("hash mismatch must return all items")
	}
	hit := client.call("liveCard.readSnapshot", cardID, hash)
	result := object(hit["result"])
	if hit["itemsHash"] != hash || number(result["revision"]) <= number(want["revision"]) {
		t.Fatal("unchanged items lost the hash or the new revision")
	}
	want["revision"] = result["revision"]
	delete(object(want["content"]), "items")
	if canonical(result) != canonical(want) {
		t.Fatalf("matching hash must omit only items: expected %s, got %s", raw(want), raw(result))
	}
	changed.Store(true)
	if _, err := s.Call(ctx, "app.invalidateFeedRequests", Object{}); err != nil {
		t.Fatal(err)
	}
	next := client.call("liveCard.load", cardID, hash)
	items := object(object(next["result"])["content"])["items"]
	if next["itemsHash"] == hash || len(text(next["itemsHash"])) != 64 || !strings.Contains(canonical(items), "Updated") {
		t.Fatal("changed items must be sent with a new hash", next)
	}
}
