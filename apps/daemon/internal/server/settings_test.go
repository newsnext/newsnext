package server

import (
	"bufio"
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
)

func workspaceTestServer(t *testing.T) *Server {
	t.Helper()
	if err := initializeContracts(); err != nil {
		t.Fatal(err)
	}
	w, err := openWorkspace(t.TempDir(), false, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { w.Close() })
	return &Server{workspace: w}
}

func TestIncompleteSettingsAreRejectedWithoutChangingData(t *testing.T) {
	for _, field := range []struct{ category, key string }{
		{"appearance", "appIconColor"}, {"appearance", "layoutDensity"},
		{"appearance", "rememberBoardScrollPosition"}, {"appearance", "timelineScrollAnchoring"},
		{"general", "blockRules"},
	} {
		t.Run(field.key, func(t *testing.T) {
			s := workspaceTestServer(t)
			root := s.workspace.root
			state := clone(s.workspace.state)
			delete(object(state.Settings[field.category]), field.key)
			if err := writePrivate(s.workspace.configPath(), state.configFile()); err != nil {
				t.Fatal(err)
			}
			saved, _ := os.ReadFile(s.workspace.configPath())
			if _, err := openWorkspace(root, false, nil); err == nil {
				t.Fatal("incomplete settings were accepted at startup")
			}
			after, _ := os.ReadFile(s.workspace.configPath())
			if string(saved) != string(after) {
				t.Fatal("rejected workspace was rewritten")
			}
		})
	}
}

func TestSharedAppIconPersistsAndRejectsInvalidChanges(t *testing.T) {
	s := workspaceTestServer(t)
	var event Event
	s.workspace.changed = func(next Event) { event = next }
	if _, err := s.patchSettings(Object{"appearance": Object{"appIconColor": "purple"}}); err != nil {
		t.Fatal(err)
	}
	published, ok := event.Payload.(settingsState)
	if event.Name != "settings.changed" || !ok || text(object(published.Settings["appearance"])["appIconColor"]) != "purple" {
		t.Fatal("shared state did not publish the App icon change")
	}
	reopened, err := openWorkspace(s.workspace.root, false, nil)
	if err != nil || !reflect.DeepEqual(reopened.Read(), s.workspace.Read()) {
		t.Fatal("shared App icon did not survive reopening", err)
	}
	defer reopened.Close()
	before := s.workspace.Read()
	disk, _ := os.ReadFile(s.workspace.path)
	for _, color := range []any{nil, "invalid", "../../icon", "#ad46ff", 3, Object{}} {
		if _, err := s.patchSettings(Object{"appearance": Object{"appIconColor": color}}); err == nil {
			t.Fatalf("invalid App icon accepted: %v", color)
		}
	}
	after, _ := os.ReadFile(s.workspace.path)
	if string(disk) != string(after) || !reflect.DeepEqual(before, s.workspace.Read()) {
		t.Fatal("invalid icon change modified shared state")
	}
	s.workspace.readonly = true
	if _, err := s.patchSettings(Object{"appearance": Object{"appIconColor": "blue"}}); err == nil {
		t.Fatal("read-only App icon change succeeded")
	}
}

func openApplicationStream(t *testing.T, ctx context.Context, s *Server, headers http.Header) (func(...string) Event, http.Header) {
	t.Helper()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, s.URL()+"/api/events", nil)
	if err != nil {
		t.Fatal(err)
	}
	request.Header = headers
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { response.Body.Close() })
	stream := bufio.NewScanner(response.Body)
	stream.Buffer(make([]byte, 4096), 1<<20)
	if response.StatusCode != http.StatusOK || response.Header.Get("Content-Type") != "text/event-stream" ||
		!stream.Scan() || stream.Text() != ": connected" || !stream.Scan() || stream.Text() != "" {
		t.Fatal("event stream did not connect", response.Status)
	}
	readEvent := func(names ...string) Event {
		t.Helper()
		for stream.Scan() {
			message, ok := strings.CutPrefix(stream.Text(), "data: ")
			if !ok {
				continue
			}
			var event Event
			if err := json.Unmarshal([]byte(message), &event); err != nil {
				t.Fatal(err)
			}
			if !stream.Scan() || stream.Text() != "" {
				t.Fatal("missing event boundary", stream.Err())
			}
			if slices.Contains(names, event.Name) {
				return event
			}
		}
		t.Fatal("expected event missing", names, stream.Err())
		return Event{}
	}
	if initial := readEvent("state"); canonical(initial.Payload) != canonical(s.workspace.Read()) {
		t.Fatal("event stream did not send the current Workspace before subsequent changes")
	}
	return readEvent, response.Header
}

func TestApplicationStreamSkipsLiveCardsOnlyForAuthenticatedDesktop(t *testing.T) {
	t.Setenv("NEWSNEXT_WEB_HOST", "127.0.0.1")
	s := browserTestApp(t)
	authorizeTestDesktop(s, "native")
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	web, _ := openApplicationStream(t, ctx, s, nil)
	desktop, nativeHeaders := openApplicationStream(t, ctx, s, http.Header{"Authorization": {"Bearer native"}})
	unknown, _ := openApplicationStream(t, ctx, s, http.Header{"Authorization": {"Bearer invalid"}})
	if nativeHeaders.Get("X-NewsNext-Stream") != "" {
		t.Fatal("desktop was assigned a Web stream ID")
	}

	// A subsequent notification proves the desktop stream advanced past the
	// large card frame without waiting to see whether a timeout expires.
	card := Event{Name: "liveCard.changed", Payload: Object{"cardId": "card", "state": Object{
		"cardId": "card", "content": Object{"items": []any{Object{"title": []string{strings.Repeat("News & <updates>\n", 5000)}}}},
	}}}
	notification := Event{Name: "collection.failed", Payload: Object{"cardId": "card", "feedId": "example:feed"}}
	s.events.publish(card)
	s.events.publish(notification)
	for _, read := range []func(...string) Event{web, unknown} {
		if got := read(card.Name, notification.Name); canonical(got) != canonical(card) {
			t.Fatalf("Web stream lost the complete card event, received %s", got.Name)
		}
	}
	if got := desktop(card.Name, notification.Name); canonical(got) != canonical(notification) {
		t.Fatalf("desktop stream expected a notification, received %s", got.Name)
	}
}

func TestApplicationStreamSkipsOnlyItsOwnCardLoad(t *testing.T) {
	t.Setenv("NEWSNEXT_WEB_HOST", "127.0.0.1")
	s := browserTestApp(t)
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Write([]byte(`<rss><channel><item><title>Post</title><link>https://example.test/post</link></item></channel></rss>`))
	}))
	defer upstream.Close()
	boardID := s.workspace.Read().Data.BoardOrder[0]
	if _, err := s.Action(ctx, "board.update", Object{"boardId": boardID, "autoCollection": Object{"enabled": false, "intervalMs": 60000}}); err != nil {
		t.Fatal(err)
	}
	created, err := s.Action(ctx, "liveCard.create", Object{"boardId": boardID, "feedId": rssFeedID, "patch": Object{"params": Object{"url": upstream.URL}}})
	if err != nil {
		t.Fatal(err)
	}
	cardID := text(object(created)["cardId"])
	const origin = "https://web.newsnext.app"
	const header = "X-NewsNext-Stream"
	first, hosted := openApplicationStream(t, ctx, s, http.Header{"Origin": {origin}})
	second, local := openApplicationStream(t, ctx, s, nil)
	streamID := hosted.Get(header)
	if len(streamID) != 16 || len(local.Get(header)) != 16 || streamID == local.Get(header) || !strings.Contains(hosted.Get("Access-Control-Expose-Headers"), header) {
		t.Fatalf("missing or shared stream identity: hosted=%v local=%v", hosted, local)
	}
	load := func(stream string) Object {
		t.Helper()
		body := raw(Object{"method": "app.action", "params": Object{"name": "liveCard.load", "input": Object{"cardId": cardID}}})
		request, err := http.NewRequestWithContext(ctx, http.MethodPost, s.URL()+"/api/rpc", strings.NewReader(string(body)))
		if err != nil {
			t.Fatal(err)
		}
		request.Header.Set("Origin", origin)
		request.Header.Set("Content-Type", "application/json")
		request.Header.Set("X-NewsNext-Client", "web")
		if stream != "" {
			request.Header.Set(header, stream)
		}
		response, err := http.DefaultClient.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		var frame Object
		if err := json.NewDecoder(response.Body).Decode(&frame); err != nil {
			t.Fatal(err)
		}
		result := object(frame["result"])
		if response.StatusCode != http.StatusOK || result["cardId"] != cardID || len(array(object(result["content"])["items"])) != 1 {
			t.Fatalf("missing card in load response: %s", raw(frame))
		}
		return result
	}
	expectCard := func(read func(...string) Event, want Object) {
		t.Helper()
		event := read("liveCard.changed")
		if canonical(object(event.Payload)["state"]) != canonical(want) {
			t.Fatalf("wrong card revision: got %s, want %s", raw(event), raw(want))
		}
	}
	expectCard(second, load(streamID))
	// The first stream's next event must be the unmarked load, with no echo
	// of its own earlier revision. Background collection reaches both streams.
	unmarked := load("")
	expectCard(first, unmarked)
	expectCard(second, unmarked)
	_, background, err := s.refreshCard(ctx, cardID)
	if err != nil {
		t.Fatal(err)
	}
	expectCard(first, jsonValue(background))
	expectCard(second, jsonValue(background))
}

func TestHostedCardLoadStreamPreflight(t *testing.T) {
	w := &webServer{enabled: true, port: 7332}
	request := httptest.NewRequest(http.MethodOptions, "http://127.0.0.1:7332/api/rpc", nil)
	request.Header.Set("Origin", "https://web.newsnext.app")
	request.Header.Set("Access-Control-Request-Method", "POST")
	request.Header.Set("Access-Control-Request-Headers", "content-type, x-newsnext-client, x-newsnext-stream")
	response := httptest.NewRecorder()
	w.ServeHTTP(response, request)
	if response.Code != http.StatusNoContent || !strings.Contains(response.Header().Get("Access-Control-Allow-Headers"), "X-NewsNext-Stream") {
		t.Fatalf("stream header rejected: %d %v", response.Code, response.Header())
	}
	request.URL.Path = "/api/widget"
	response = httptest.NewRecorder()
	w.ServeHTTP(response, request)
	if response.Code != http.StatusForbidden {
		t.Fatal("stream header accepted outside RPC")
	}
}

func TestApplicationStreamSendsSettingsAndWebPortChanges(t *testing.T) {
	s, ctx := newCardSocketTest(t)
	readEvent, _ := openApplicationStream(t, ctx, s, nil)
	socket := openCardSocket(t, ctx, s)
	result, err := s.Call(ctx, "app.patchSettings", Object{"patch": Object{"appearance": Object{"appIconColor": "purple"}}})
	if err != nil {
		t.Fatal(err)
	}
	event := readEvent("state", "settings.changed")
	if event.Name != "settings.changed" || canonical(event.Payload) != canonical(result) {
		t.Fatal("event stream did not send the committed settings alone", event.Name)
	}
	if frame := socket.read(); canonical(frame) != canonical(event) {
		t.Fatal("socket and event stream disagree on committed settings")
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := listener.Addr().(*net.TCPAddr).Port
	listener.Close()
	// Simulate a failed save after binding. The candidate port must be released
	// and both existing streams must survive for the successful retry.
	change := Object{"port": port, "lanAccess": false}
	s.workspace.mu.Lock()
	s.workspace.readonly = true
	s.workspace.mu.Unlock()
	_, err = s.Call(ctx, "app.updateWebAccess", change)
	s.workspace.mu.Lock()
	s.workspace.readonly = false
	s.workspace.mu.Unlock()
	if err == nil || errorValue(err).Code != "READ_ONLY" {
		t.Fatalf("expected a failed configuration write, got %v", err)
	}
	if _, err := s.Call(ctx, "app.updateWebAccess", change); err != nil {
		t.Fatal(err)
	}
	if portEvent := readEvent(webServerChanged); number(object(portEvent.Payload)["port"]) != float64(port) {
		t.Fatal("retired event stream did not report the new port", portEvent.Payload)
	}
	frame := socket.read()
	if frame["name"] == "daemon.statusChanged" {
		frame = socket.read()
	}
	if canonical(frame) != canonical(webServerPortEvent(port)) {
		t.Fatal("retiring socket did not announce the new port", frame)
	}
	socket.expectClosed()
}

func TestLayoutDensitySettings(t *testing.T) {
	s := workspaceTestServer(t)
	for _, density := range []string{"comfortable", "standard", "compact"} {
		if _, err := s.patchSettings(Object{"appearance": Object{"layoutDensity": density}}); err != nil {
			t.Fatal(err)
		}
		reopened, err := openWorkspace(s.workspace.root, false, nil)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { reopened.Close() })
		if got := object(reopened.Read().Settings["appearance"])["layoutDensity"]; got != density {
			t.Fatalf("layout density did not survive reopening: %v", got)
		}
	}
	before := canonical(s.workspace.Read())
	for _, invalidValue := range []any{"", "wide", nil, 1} {
		if _, err := s.patchSettings(Object{"appearance": Object{"layoutDensity": invalidValue}}); err == nil {
			t.Fatalf("accepted invalid layout density: %v", invalidValue)
		}
		if canonical(s.workspace.Read()) != before {
			t.Fatal("invalid density changed saved state")
		}
	}
}

func TestScrollSettings(t *testing.T) {
	for _, key := range []string{"timelineScrollAnchoring", "rememberBoardScrollPosition"} {
		t.Run(key, func(t *testing.T) { testScrollSetting(t, key) })
	}
}

func testScrollSetting(t *testing.T, key string) {
	s := workspaceTestServer(t)
	if got := object(s.workspace.Read().Settings["appearance"])[key]; got != true {
		t.Fatalf("expected scroll setting by default, got %v", got)
	}
	if _, err := s.patchSettings(Object{"appearance": Object{key: false}}); err != nil {
		t.Fatal(err)
	}
	saved, err := openWorkspace(s.workspace.root, false, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer saved.Close()
	if got := object(saved.Read().Settings["appearance"])[key]; got != false {
		t.Fatalf("expected disabled scroll setting to survive reopening, got %v", got)
	}
	for _, value := range []any{nil, "false", 0} {
		if _, err := s.patchSettings(Object{"appearance": Object{key: value}}); err == nil {
			t.Fatalf("accepted invalid scroll setting value: %v", value)
		}
	}
}

func TestAppearancePatchPreservesValidationAndNormalization(t *testing.T) {
	s := workspaceTestServer(t)
	font := strings.Repeat("字", 198)
	if _, err := s.patchSettings(Object{"appearance": Object{"fontFamily": " " + font + " ", "fontSize": 24}}); err != nil {
		t.Fatal(err)
	}
	before := s.workspace.Read()
	appearance := object(before.Settings["appearance"])
	if appearance["fontFamily"] != font || appearance["fontSize"] != float64(24) {
		t.Fatal("valid appearance changes were not normalized")
	}
	for _, patch := range []Object{
		{"fontFamily": strings.Repeat("字", 201)},
		{"fontFamily": "Arial\u0085"},
		{"fontSize": 16.5},
		{"fontSize": "16"},
		{"unknown": true},
	} {
		patch["themeMode"] = "dark"
		if _, err := s.patchSettings(Object{"appearance": patch}); err == nil {
			t.Fatalf("accepted invalid appearance patch: %v", patch)
		}
		if !reflect.DeepEqual(before, s.workspace.Read()) {
			t.Fatal("invalid appearance patch changed the workspace")
		}
	}
}

func TestResetData(t *testing.T) {
	s := workspaceTestServer(t)
	before := s.workspace.Read()
	if _, err := s.resetData(t.Context(), Object{"boardName": "New board"}); err != nil {
		t.Fatal(err)
	}
	state := s.workspace.Read()
	if state.Revision != before.Revision+1 || len(state.Data.BoardOrder) != 1 || state.Data.Boards[state.Data.BoardOrder[0]].Name != "New board" || !reflect.DeepEqual(state.Settings, contracts.Defaults) {
		t.Fatal("reset was not one complete state mutation")
	}
	s.workspace.readonly = true
	if _, err := s.resetData(t.Context(), Object{"boardName": "Denied"}); err == nil {
		t.Fatal("read-only reset accepted")
	}
}

func TestSettingsAcceptOnlyCanonicalShortcutChords(t *testing.T) {
	for _, value := range []string{"Mod+K", "Space", "Control+Alt+Shift+F24", "Meta+ArrowLeft", "Shift+?"} {
		if !validShortcut(value) {
			t.Fatalf("canonical shortcut rejected: %s", value)
		}
	}
	for _, value := range []string{"", "esc", "Ctrl+K", "Cmd+K", "Option+K", "mod+K", "Mod+Mod+K", "NotAHotkey", "Mod+", "Mod+F25"} {
		if validShortcut(value) {
			t.Fatalf("noncanonical shortcut accepted: %s", value)
		}
	}
}

func TestBlockRulesPersistAndFollowLiveCardLifetime(t *testing.T) {
	s := workspaceTestServer(t)
	_, err := s.workspace.Mutate(t.Context(), func(state *State) (any, error) {
		state.Data = validationWorkspace(2, 0)
		return nil, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	var events []string
	s.workspace.changed = func(e Event) { events = append(events, e.Name) }
	rules := []any{
		Object{"text": "Sale", "field": "title", "scope": "all"},
		Object{"text": "广告", "field": "content", "scope": "source", "target": "test"},
		Object{"text": "作者", "field": "info", "scope": "feed", "target": "test:feed"},
		Object{"text": "^Promo", "regex": true, "field": "title", "scope": "cardTitle", "target": "News$", "targetRegex": true},
		Object{"text": "Sale", "field": "all", "scope": "liveCard", "target": "card-1"},
		Object{"text": "Sale", "field": "all", "scope": "liveCard", "target": "card-0"},
	}
	if _, err := s.patchSettings(Object{"general": Object{"blockRules": rules}}); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(events, []string{"settings.changed"}) {
		t.Fatal("unexpected events", events)
	}
	check := func(want []any) {
		t.Helper()
		w, err := openWorkspace(s.workspace.root, true, nil)
		if err != nil {
			t.Fatal(err)
		}
		defer w.Close()
		if got := object(w.Read().Settings["general"])["blockRules"]; canonical(got) != canonical(want) {
			t.Fatal("unexpected saved rules", got)
		}
	}
	check(rules)
	_, err = s.workspace.Mutate(t.Context(), func(state *State) (any, error) {
		return applyWorkspaceAction(state, "liveCard.delete", Object{"cardId": "card-0"}, nil)
	})
	if err != nil {
		t.Fatal(err)
	}
	check(rules[:5])
	if _, err := s.patchSettings(Object{"general": Object{"blockRules": []any{}}}); err != nil {
		t.Fatal(err)
	}
	check([]any{})
}

func TestBlockRulesRejectInvalidSettingsAtomically(t *testing.T) {
	s := workspaceTestServer(t)
	before := s.workspace.Read()
	rule := Object{"text": "Sale", "field": "title", "scope": "all"}
	for _, value := range []any{
		nil, "sale", []any{nil}, []any{Object{"text": " ", "field": "title", "scope": "all"}},
		[]any{Object{"text": strings.Repeat("字", 257), "field": "title", "scope": "all"}},
		[]any{Object{"text": "sale", "scope": "all", "field": "unknown"}},
		[]any{Object{"text": "sale", "scope": "all", "field": "title", "target": "test"}},
		[]any{Object{"text": "sale", "scope": "source", "field": "title"}},
		[]any{Object{"text": "sale", "scope": "feed", "field": "title", "target": "test"}},
		[]any{Object{"text": "sale", "scope": "liveCard", "field": "title", "target": "gone"}},
		[]any{Object{"text": "sale", "scope": "other", "field": "title"}},
		[]any{rule, Object{"text": "sale", "field": "title", "scope": "all"}},
		[]any{Object{"text": "(", "regex": true, "field": "title", "scope": "all"}},
		[]any{Object{"text": "ok", "regex": "true", "field": "title", "scope": "all"}},
		[]any{Object{"text": "ok", "field": "title", "scope": "cardTitle", "target": "[", "targetRegex": true}},
		[]any{Object{"text": "ok", "field": "title", "scope": "source", "target": "test", "targetRegex": true}},
		[]any{Object{"text": "ok", "field": "title", "scope": "all", "targetRegex": true}},
	} {
		if _, err := s.patchSettings(Object{"general": Object{"blockRules": value}, "appearance": Object{"fontSize": 20}}); err == nil {
			t.Fatalf("accepted %v", value)
		}
		if !reflect.DeepEqual(before, s.workspace.Read()) {
			t.Fatal("invalid rules changed the workspace")
		}
	}
}
