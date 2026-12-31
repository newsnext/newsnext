package server

import (
	"bytes"
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
)

func browserTestApp(t testing.TB) *Server {
	t.Helper()
	t.Setenv("NEWSNEXT_WEB_PORT", "0")
	resources, _ := filepath.Abs("../../dist")
	app, err := Start(Options{Root: t.TempDir(), Resources: resources, Create: true})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { app.Close(context.Background()) })
	return app
}

func TestBrowserOfflineReportsLossOfConnectionWithoutWaitingForCollection(t *testing.T) {
	app := browserTestApp(t)
	events, cancel := app.Subscribe()
	defer cancel()

	connect := func(id string) *Peer {
		t.Helper()
		connectTestBrowser(t, app, id, func(context.Context, string, Object) (any, error) {
			return nil, nil
		})
		app.browsers.mu.Lock()
		defer app.browsers.mu.Unlock()
		return app.browsers.clients[id].peer
	}
	type browserEvents struct {
		changed, selection, offline int
	}
	expectEvents := func(want browserEvents) {
		t.Helper()
		var got browserEvents
		for {
			select {
			case event := <-events:
				switch event.Name {
				case "browser.changed":
					got.changed++
				case "browser.selectionChanged":
					got.selection++
				case "browser.offline":
					got.offline++
				}
			default:
				if got != want {
					t.Fatalf("Browser events = %+v, want %+v", got, want)
				}
				return
			}
		}
	}

	first := connect("first")
	online := app.browsers.onlineContext("")
	second := connect("second")
	connect("unselected").Close()
	expectEvents(browserEvents{changed: 4, selection: 1})
	choice := app.browsers.status()["revision"]
	first.Close()
	expectEvents(browserEvents{changed: 1, offline: 1})
	if app.browsers.onlineContext("") != nil || online.Err() == nil {
		t.Fatal("Selected browser disconnect did not cancel availability")
	}
	connect("third")
	expectEvents(browserEvents{changed: 1})
	if status := app.browsers.status(); status["defaultBrowserConnectionId"] != "first" || status["revision"] != choice || app.browsers.onlineContext("") != nil {
		t.Fatalf("Another browser replaced the offline selection: %v", status)
	}
	reconnected := connect("first")
	expectEvents(browserEvents{changed: 1})
	if app.browsers.onlineContext("") == nil || app.browsers.status()["revision"] != choice {
		t.Fatal("Reconnection did not restore the saved selection")
	}
	reconnected.Close()
	expectEvents(browserEvents{changed: 1, offline: 1})
	if _, err := app.browsers.Select("second"); err != nil {
		t.Fatal(err)
	}
	expectEvents(browserEvents{changed: 1, selection: 1})
	if app.browsers.onlineContext("") == nil {
		t.Fatal("Manual selection did not restore availability")
	}
	connect("first").Close()
	expectEvents(browserEvents{changed: 2})
	second.Close()
	second.Close()
	expectEvents(browserEvents{changed: 1, offline: 1})
	connect("second")
	app.browsers.close()
	expectEvents(browserEvents{changed: 1})
}

func TestBrowserIconsUseSharedSettingsOnConnectChangeAndReconnect(t *testing.T) {
	app := browserTestApp(t)
	if _, err := app.patchSettings(Object{"appearance": Object{"appIconColor": "purple"}}); err != nil {
		t.Fatal(err)
	}
	handler := func(context.Context, string, Object) (any, error) { return nil, nil }
	one := connectTestBrowser(t, app, "one", handler)
	two := connectTestBrowser(t, app, "two", handler)
	expect := func(browser *testBrowser, kind, color string) {
		t.Helper()
		select {
		case message := <-browser.messages:
			if len(message) != 2 || message["type"] != kind || message["appIconColor"] != color {
				t.Fatalf("unexpected browser icon metadata: %s", raw(message))
			}
		case <-time.After(2 * time.Second):
			t.Fatal("browser icon update was not delivered")
		}
	}
	expect(one, "ready", "purple")
	expect(two, "ready", "purple")
	stale := app.workspace.Read()
	object(stale.Settings["appearance"])["appIconColor"] = "red"
	if _, err := app.patchSettings(Object{"appearance": Object{"fontSize": 18}}); err != nil {
		t.Fatal(err)
	}
	app.events.publish(Event{Name: "state", Payload: workspaceSnapshot{RawMessage: raw(stale), settings: stale.settingsState()}})
	if _, err := app.workspace.Mutate(t.Context(), func(state *State) (any, error) {
		object(state.Settings["appearance"])["appIconColor"] = "amber"
		return nil, nil
	}); err != nil {
		t.Fatal(err)
	}
	expect(one, "icon", "amber")
	expect(two, "icon", "amber")
	for _, color := range []string{"blue", "teal"} {
		if _, err := app.patchSettings(Object{"appearance": Object{"appIconColor": color}}); err != nil {
			t.Fatal(err)
		}
		expect(one, "icon", color)
		expect(two, "icon", color)
	}
	one.peer.Close()
	one = connectTestBrowser(t, app, "one", handler)
	expect(one, "ready", "teal")
}

func TestBrowserBinaryStreamingAndQueue(t *testing.T) {
	app := browserTestApp(t)
	reader, writer := io.Pipe()
	defer writer.Close()
	browser := connectTestBrowser(t, app, "one", func(ctx context.Context, _ string, _ Object) (any, error) {
		response := testHTTPResponse("https://example.test/final", 200, nil)
		response.Body = reader
		context.AfterFunc(ctx, func() { reader.Close() })
		return response, nil
	})
	_ = browser
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	request, _ := http.NewRequestWithContext(ctx, "GET", "https://example.test/start", nil)
	response, err := app.browsers.fetch(request, nil, app.networkQueue, browserFetchOptions{})
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	first := []byte{0, 255, 128, 0xd6, 0xd0}
	written := make(chan error, 1)
	go func() { _, err := writer.Write(first); written <- err }()
	got := make([]byte, len(first))
	if _, err := io.ReadFull(response.Body, got); err != nil || !bytes.Equal(got, first) {
		t.Fatalf("Binary bytes changed: %v %v", got, err)
	}
	select {
	case err := <-written:
		if err != nil {
			t.Fatal(err)
		}
	case <-ctx.Done():
		t.Fatal("First bytes required EOF")
	}
	// The host slot remains occupied for the whole body.
	acquired := make(chan func(), 1)
	go func() {
		release, err := app.networkQueue.acquire(ctx, "https://example.test/next")
		if err == nil {
			acquired <- release
		}
	}()
	select {
	case release := <-acquired:
		release()
		t.Fatal("Browser fetch released queue at response headers")
	case <-time.After(30 * time.Millisecond):
	}
	response.Body.Close()
	select {
	case release := <-acquired:
		release()
	case <-ctx.Done():
		t.Fatal("Closing response did not release queue")
	}
}
func TestBrowserChunkBackpressureAndLimits(t *testing.T) {
	app := browserTestApp(t)
	browser := connectTestBrowser(t, app, "one", func(ctx context.Context, _ string, _ Object) (any, error) { <-ctx.Done(); return nil, ctx.Err() })
	session := app.browsers.Capture("").client.session
	id, operation, err := session.begin(context.Background(), Object{"name": "browser.fetch", "input": Object{}}, nil, true)
	if err != nil {
		t.Fatal(err)
	}
	defer session.finish(id, nil)
	operation.mu.Lock()
	operation.head = true
	operation.mu.Unlock()
	finished := make(chan int, 1)
	go func() {
		response, err := browser.upload("/api/browser/requests/"+id+"/body", "application/octet-stream", strings.NewReader("binary"), http.Header{"X-Newsnext-Sequence": []string{"0"}})
		if err != nil {
			finished <- 0
			return
		}
		defer response.Body.Close()
		finished <- response.StatusCode
	}()
	select {
	case <-finished:
		t.Fatal("Upload acknowledged without consuming bytes")
	case <-time.After(30 * time.Millisecond):
	}
	body := make([]byte, 6)
	if _, err := io.ReadFull(operation.reader, body); err != nil || string(body) != "binary" {
		t.Fatal("Invalid chunk", err)
	}
	select {
	case status := <-finished:
		if status != 204 {
			t.Fatal(status)
		}
	case <-time.After(time.Second):
		t.Fatal("Upload did not acknowledge consumed chunk")
	}
	response, err := browser.upload("/api/browser/requests/"+id+"/body", "application/octet-stream", nil, http.Header{"X-Newsnext-Sequence": []string{"0"}})
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != 409 {
		t.Fatal("Duplicate chunk accepted")
	}
	response, err = browser.upload("/api/browser/requests/"+id+"/body", "application/octet-stream", strings.NewReader(strings.Repeat("x", browserChunkLimit+1)), http.Header{"X-Newsnext-Sequence": []string{"1"}})
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != 413 {
		t.Fatal("Oversized chunk accepted")
	}
}
func TestBrowserHTTPAuthentication(t *testing.T) {
	app := browserTestApp(t)
	browser := connectTestBrowser(t, app, "one", func(context.Context, string, Object) (any, error) { return Object{}, nil })
	headers := http.Header{"Authorization": []string{"Bearer " + browser.token}}
	for _, origin := range []string{browser.url, "https://evil.test", "chrome-extension://id/path", "moz-extension://user@id"} {
		request, _ := http.NewRequest("GET", browser.url+"/api/browser/events", nil)
		request.Header = headers.Clone()
		request.Header.Set("Origin", origin)
		response, err := http.DefaultClient.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		response.Body.Close()
		if response.StatusCode != 403 {
			t.Fatal("Untrusted origin accepted", origin)
		}
	}
	request := httptest.NewRequest("GET", browser.url+"/api/browser/events", nil)
	request.RemoteAddr = "192.168.1.2:1234"
	request.Header = headers
	result := httptest.NewRecorder()
	app.web.ServeHTTP(result, request)
	if result.Code != 403 {
		t.Fatal("LAN request accepted")
	}
	request.RemoteAddr = "127.0.0.1:1234"
	request.Host = strings.TrimPrefix(app.URL(), "http://")
	result = httptest.NewRecorder()
	app.web.ServeHTTP(result, request)
	if result.Code != http.StatusForbidden {
		t.Fatal("Web hostname accepted for browser session")
	}
	request = httptest.NewRequest("GET", browser.url+"/api/browser/events", nil)
	request.RemoteAddr = "127.0.0.1:1234"
	request.Header = http.Header{"Authorization": []string{"Bearer desktop-token"}}
	result = httptest.NewRecorder()
	app.web.ServeHTTP(result, request)
	if result.Code != 401 {
		t.Fatal("Unrelated session accepted")
	}
	browser.peer.Close()
	deadline := time.Now().Add(time.Second)
	for {
		request, _ := http.NewRequest("GET", browser.url+"/api/browser/events", nil)
		request.Header = headers.Clone()
		response, err := http.DefaultClient.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		response.Body.Close()
		if response.StatusCode == 401 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("Native closure did not revoke HTTP")
		}
		time.Sleep(time.Millisecond)
	}
}
func TestBrowserSharesWebPortAndReauthenticates(t *testing.T) {
	t.Setenv("NEWSNEXT_WEB_HOST", "127.0.0.1")
	app := browserTestApp(t)
	first := connectTestBrowser(t, app, "one", nil)
	selection := app.workspace.browserSelection().Revision
	lease := app.browsers.Capture("")
	events, cancel := app.Subscribe()
	defer cancel()
	if first.url != app.web.localURL() || len(app.web.listeners) != 1 {
		t.Fatal("Expected one shared Web listener", first.url)
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := listener.Addr().(*net.TCPAddr).Port
	listener.Close()
	if _, err := app.Call(t.Context(), "app.updateWebAccess", Object{"port": port, "lanAccess": false}); err != nil {
		t.Fatal(err)
	}
	select {
	case <-first.ctx.Done():
	case <-time.After(2 * time.Second):
		t.Fatal("Old browser stream was not retired")
	}
	second := connectTestBrowser(t, app, "one", nil)
	if app.workspace.browserSelection().Revision != selection || app.browsers.status()["revision"] != selection {
		t.Fatal("Reconnecting the same browser changed the saved selection")
	}
	if lease.Context.Err() == nil || app.browsers.Assert(lease) == nil || app.browsers.Capture("").Revision == lease.Revision {
		t.Fatal("Old browser work survived a new session")
	}
	for len(events) > 0 {
		if (<-events).Name == "browser.selectionChanged" {
			t.Fatal("Reconnection invalidated unrelated Feed queries")
		}
	}
	if second.url == first.url || second.url != app.web.localURL() {
		t.Fatal("Browser did not follow Web port change", second.url)
	}
	req := httptest.NewRequest("GET", second.url+"/api/browser/events", nil)
	req.RemoteAddr = "127.0.0.1:1234"
	req.Header.Set("Authorization", "Bearer "+first.token)
	response := httptest.NewRecorder()
	app.web.ServeHTTP(response, req)
	if response.Code != http.StatusUnauthorized {
		t.Fatal("Old browser session survived port change", response.Code)
	}
}

func TestBrowserSharesPortWithSpecificWebInterface(t *testing.T) {
	t.Setenv("NEWSNEXT_WEB_HOST", "::1")
	app := browserTestApp(t)
	browser := connectTestBrowser(t, app, "one", nil)
	if browser.url != app.web.localURL() || len(app.web.listeners) != 2 {
		t.Fatal("Missing IPv4 loopback on the Web port", browser.url)
	}
}

func TestBrowserWebAddressFollowsWebAccess(t *testing.T) {
	app := browserTestApp(t)
	browser := connectTestBrowser(t, app, "one", nil)
	address := func() (*http.Response, Object) {
		t.Helper()
		response, err := browser.send("/api/browser/rpc", Object{"method": "browser.webAddress", "params": Object{}})
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		var value Object
		if err := json.NewDecoder(response.Body).Decode(&value); err != nil {
			t.Fatal(err)
		}
		return response, value
	}
	if response, value := address(); response.StatusCode != http.StatusOK || object(value["result"])["url"] != app.URL() {
		t.Fatalf("Web shortcut address: %d %v", response.StatusCode, value)
	}
	if _, err := app.Call(t.Context(), "app.updateWebAccess", Object{"enabled": false, "lanAccess": false}); err != nil {
		t.Fatal(err)
	}
	if response, value := address(); response.StatusCode != http.StatusBadRequest || object(value["error"])["code"] != "FORBIDDEN" {
		t.Fatalf("Disabled web shortcut: %d %v", response.StatusCode, value)
	}
}

func TestFetchDiagnosticsRedaction(t *testing.T) {
	app := browserTestApp(t)
	connectTestBrowser(t, app, "one", func(context.Context, string, Object) (any, error) {
		response := testHTTPResponse("https://example.test/end?token=secret", 200, []byte("private body"))
		response.Header.Set("Set-Cookie", "private cookie")
		response.Header.Set("Content-Type", "text/plain")
		return response, nil
	})
	diagnostics := &fetchDiagnostics{}
	request, _ := http.NewRequest("GET", "https://example.test/start?api_key=secret", nil)
	request.Header.Set("Authorization", "Bearer secret")
	lease := app.browsers.Capture("")
	response, err := traceFetch(request, networkExtensionFetch, lease.ID, diagnostics, func(request *http.Request) (*http.Response, error) {
		return app.browsers.fetch(request, lease, app.networkQueue, browserFetchOptions{})
	})
	if err != nil {
		t.Fatal(err)
	}
	io.Copy(io.Discard, response.Body)
	response.Body.Close()
	traces := diagnostics.snapshot()
	encoded, _ := json.Marshal(traces)
	if len(traces) != 1 || traces[0]["complete"] != true || number(traces[0]["bytes"]) != 12 || strings.Contains(string(encoded), "secret") || strings.Contains(string(encoded), "private") {
		t.Fatalf("Invalid diagnostics: %s", encoded)
	}
}

func TestDeveloperFailureDiagnostics(t *testing.T) {
	app := browserTestApp(t)
	connectTestBrowser(t, app, "one", func(context.Context, string, Object) (any, error) {
		return testHTTPResponse("https://example.test/feed", 200, []byte("invalid JSON")), nil
	})
	source := Object{"title": "Example", "color": "blue", "feeds": []any{Object{
		"id": "feed", "network": testNetwork("https://example.test", networkExtensionFetch),
		"loader": Object{"type": "json", "url": "https://example.test/feed", "items": "rows", "fields": Object{"title": "title", "url": "url"}},
	}}}
	directory := t.TempDir()
	widget := Object{"title": "Test", "network": testNetwork("https://example.test", networkExtensionFetch), "loader": Object{"type": "custom", "load": "./data.js#load"}}
	if err := writePrivate(filepath.Join(directory, "widget.json"), widget); err != nil {
		t.Fatal(err)
	}
	if err := writePrivateBytes(filepath.Join(directory, "data.js"), []byte(`export function load(_, ctx){return ctx.fetch("https://example.test/feed", {retry:0}).json()}`)); err != nil {
		t.Fatal(err)
	}
	for _, call := range []string{
		"client.feed.debug({feedId:" + string(raw(writePreviewManifest(t, source)+":feed")) + "})",
		"client.widget.debug({widgetId:" + string(raw(directory)) + "})",
	} {
		script := `try{await ` + call + `}catch(error){return {code:error.code,diagnostics:error.diagnostics}}`
		result, err := app.Call(t.Context(), "javascript.eval", Object{"script": script})
		if err != nil {
			t.Fatal(err)
		}
		var value Object
		if json.Unmarshal([]byte(text(object(result)["stdout"])), &value) != nil || len(array(value["diagnostics"])) != 1 {
			t.Fatalf("Failure lost diagnostics for %s: %s", call, raw(result))
		}
	}
}

func TestBrowserDisconnectCancelsQueuedFetch(t *testing.T) {
	app := browserTestApp(t)
	browser := connectTestBrowser(t, app, "one", func(context.Context, string, Object) (any, error) {
		t.Error("Queued fetch reached the browser")
		return nil, nil
	})
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	release, err := app.networkQueue.acquire(ctx, "https://example.test/")
	if err != nil {
		t.Fatal(err)
	}
	defer release()
	finished := make(chan error, 1)
	go func() {
		request, _ := http.NewRequestWithContext(ctx, "GET", "https://example.test/", nil)
		response, err := app.browsers.fetch(request, nil, app.networkQueue, browserFetchOptions{})
		if response != nil {
			response.Body.Close()
		}
		finished <- err
	}()
	for {
		app.networkQueue.mu.Lock()
		waiting := app.networkQueue.waiting
		app.networkQueue.mu.Unlock()
		if waiting == 1 {
			break
		}
		select {
		case <-ctx.Done():
			t.Fatal("Fetch did not queue")
		case <-time.After(time.Millisecond):
		}
	}
	browser.peer.Close()
	select {
	case err := <-finished:
		if errorValue(err).Code != "BROWSER_DISCONNECTED" {
			t.Fatal("Lost disconnect error", err)
		}
	case <-ctx.Done():
		t.Fatal("Disconnected fetch remained queued")
	}
}
func TestBrowserRequestBodyIsSingleUseAndBounded(t *testing.T) {
	app := browserTestApp(t)
	browser := connectTestBrowser(t, app, "one", func(ctx context.Context, _ string, _ Object) (any, error) { <-ctx.Done(); return nil, ctx.Err() })
	session := app.browsers.Capture("").client.session
	for _, large := range []bool{false, true} {
		bytes := []byte{0, 255, 128}
		if large {
			bytes = make([]byte, browserBodyLimit+1)
		}
		id, _, err := session.begin(context.Background(), Object{"name": "browser.fetch", "input": Object{}}, io.NopCloser(strings.NewReader(string(bytes))), true)
		if err != nil {
			t.Fatal(err)
		}
		read := func() *http.Response {
			request, _ := http.NewRequest("GET", browser.url+"/api/browser/requests/"+id+"/request-body", nil)
			request.Header.Set("Authorization", "Bearer "+browser.token)
			response, err := http.DefaultClient.Do(request)
			if err != nil {
				t.Fatal(err)
			}
			return response
		}
		response := read()
		body, err := io.ReadAll(response.Body)
		response.Body.Close()
		if large {
			if response.StatusCode != 413 {
				t.Fatal("Oversized request body accepted")
			}
		} else {
			if err != nil || string(body) != string(bytes) {
				t.Fatal("Request body bytes changed", err)
			}
			response = read()
			response.Body.Close()
			if response.StatusCode != 409 {
				t.Fatal("Request body replayed")
			}
		}
		session.finish(id, nil)
	}
}

func TestBrowserDecodedContentEncoding(t *testing.T) {
	app := browserTestApp(t)
	payload := []byte(`{"value":"` + strings.Repeat("新闻", 20000) + `"}`)
	connectTestBrowser(t, app, "one", func(context.Context, string, Object) (any, error) {
		response := testHTTPResponse("https://example.test/feed", 200, payload)
		// Browser fetch exposes decoded bytes while retaining upstream encoding headers.
		response.Header.Set("Content-Encoding", "gzip")
		response.Header.Set("Content-Type", "application/json")
		response.Header.Set("Content-Length", "100")
		return response, nil
	})
	result, err := runTestWidget(t, app, `const value=await ctx.fetch('https://example.test/feed',{retry:0}).json();return value.value.length`)
	if err != nil || result != float64(40000) {
		t.Fatalf("Browser body decoded twice or truncated: %s %v", raw(result), err)
	}
}
