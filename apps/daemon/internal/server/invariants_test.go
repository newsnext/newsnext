package server

import (
	"bytes"
	"context"
	"crypto/sha256"
	"fmt"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
	"newsnext/server/internal/requestpolicy"
	"newsnext/server/internal/script"
)

func TestCanonicalIdentity(t *testing.T) {
	for _, test := range []struct {
		value    any
		expected string
	}{
		{Object{"2": 2, "10": 10, "z": Object{"b": 1, "a": 2}}, `{"10":10,"2":2,"z":{"a":2,"b":1}}`},
		{Object{"𐀀": 1, "\uE000": 2}, "{\"\uE000\":2,\"𐀀\":1}"},
		{0.000001234, "1.234e-6"},
		{-0.000001234, "-1.234e-6"},
		{0.00001, "0.00001"},
		{math.Copysign(0, -1), "0"},
		{float64(9007199254740991), "9007199254740991"},
		{json.RawMessage(`{"stats":{"z":1e+2,"a":[2010.0,-0]},"__proto__":{"ok":true}}`), `{"__proto__":{"ok":true},"stats":{"a":[2010,0],"z":100}}`},
		{[]any{true, nil, "新闻\u2028"}, "[true,null,\"新闻\u2028\"]"},
	} {
		if actual := canonical(test.value); actual != test.expected {
			t.Fatalf("canonical: %q != %q", actual, test.expected)
		}
		want := sha256.Sum256([]byte("history-content\x00" + test.expected))
		if !bytes.Equal(fingerprintBytes("history-content", test.value), want[:]) {
			t.Fatal("Persisted content fingerprint changed", test.expected)
		}
	}
	if fingerprint("metrics", Object{"a": 1}) == fingerprint("content", Object{"a": 1}) {
		t.Fatal("Fingerprint domains overlap")
	}
	if fingerprint("content", Object{"a": 1, "b": 2}) != fingerprint("content", Object{"b": 2, "a": 1}) ||
		fingerprint("content", []any{1, 2}) == fingerprint("content", []any{2, 1}) ||
		fingerprint("metrics", json.RawMessage(`{"views":2010.0}`)) != fingerprint("metrics", Object{"views": 2010}) {
		t.Fatal("Fingerprint normalization changed object, array or numeric identity")
	}
	key := requestKey("worker", "source:feed", Object{"a": 1, "b": 2})
	if key != requestKey("worker", "source:feed", Object{"b": 2, "a": 1}) ||
		key == requestKey("other", "source:feed", Object{"a": 1, "b": 2}) ||
		key == requestKey("worker", "other:feed", Object{"a": 1, "b": 2}) ||
		key == requestKey("worker", "source:feed", Object{"a": 2, "b": 2}) {
		t.Fatal("Feed request identity lost scope, Feed or parameter isolation")
	}
	for _, value := range []float64{math.NaN(), math.Inf(1), math.Inf(-1)} {
		t.Run(fmt.Sprint(value), func(t *testing.T) {
			defer func() {
				if recover() == nil {
					t.Fatal("Accepted a non-finite JSON number")
				}
			}()
			canonical(Object{"nested": []any{value}})
		})
	}
}
func TestWorkspaceAtomicMutations(t *testing.T) {
	if err := initializeContracts(); err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	workspace, err := openWorkspace(root, false, nil)
	if err != nil {
		t.Fatal(err)
	}
	boardID := workspace.Read().Data.BoardOrder[0]
	var workers sync.WaitGroup
	for range 20 {
		workers.Go(func() {
			_, err := workspace.Mutate(t.Context(), func(state *State) (any, error) {
				return mutateData(&state.Data, "board.create", Object{"name": "Concurrent"}, nil)
			})
			if err != nil {
				t.Error(err)
			}
		})
	}
	workers.Wait()
	defer workspace.Close()
	if state := workspace.Read(); state.Revision != 20 || len(state.Data.BoardOrder) != 21 {
		t.Fatal("Concurrent mutation was lost")
	}
	before, _ := os.ReadFile(workspace.path)
	_, err = workspace.Mutate(t.Context(), func(state *State) (any, error) { state.Data.BoardOrder = []string{boardID}; return nil, nil })
	if err == nil {
		t.Fatal("Invalid Workspace accepted")
	}
	after, _ := os.ReadFile(workspace.path)
	if string(before) != string(after) {
		t.Fatal("Failed mutation changed disk state")
	}
	reopened, err := openWorkspace(root, true, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	if canonical(reopened.Read()) != canonical(workspace.Read()) {
		t.Fatal("failed mutation changed persisted state")
	}
}
func TestHistorySearchAndExport(t *testing.T) {
	t.Setenv("NEWSNEXT_WEB_PORT", "0")
	root := t.TempDir()
	resources, _ := filepath.Abs("../../dist")
	app, err := Start(Options{Root: root, Resources: resources, Create: true})
	if err != nil {
		t.Fatal(err)
	}
	defer app.Close(context.Background())
	ctx := context.Background()
	feed := Object{"id": "test:feed", "version": 1, "metadata": Object{"type": "ranking"}}
	for index := int64(1); index <= 251; index++ {
		load := Load{Params: Object{}, FetchedAt: index, Result: FeedResult{Feed: feed, Items: []json.RawMessage{json.RawMessage(fmt.Sprintf(`{"url":"https://example.test/%d","title":["新闻 result"],"info":{"z":1,"a":2},"publishedAt":%d}`, index, index))}}}
		if _, err := app.database.Retain("daemon", load); err != nil {
			t.Fatal(err)
		}
	}
	page, err := app.queryHistory(ctx, Object{"type": "datasets"})
	if err != nil {
		t.Fatal(err)
	}
	dataset := page["datasets"].([]Dataset)[0]
	rows := 0
	err = app.SDK(ctx, Object{"version": 1, "method": "history.export", "datasetId": dataset.ID}, func(value any) error {
		rows++
		if int64(number(object(value)["observedAt"])) != int64(rows) {
			return fmt.Errorf("Unexpected export order")
		}
		return nil
	})
	if err != nil || rows != 251 {
		t.Fatalf("Export: %d %v", rows, err)
	}
	result, err := app.Call(ctx, "javascript.eval", Object{"script": fmt.Sprintf(`let count=0;for await(const row of client.history.export({datasetId:%q})){if(row.observedAt!==++count)throw new Error('Export order changed')}return count`, dataset.ID)})
	if err != nil || object(result)["stdout"] != "251\n" {
		t.Fatalf("Embedded SDK export: %s %v", raw(result), err)
	}
	search, err := app.database.search(ctx, []scopedCard{{"a", Card{FeedID: "test:feed", HistoryScopeID: "daemon", Patch: Object{}}}}, Object{"keyword": "新闻", "limit": 500, "descending": true}, nil)
	if err != nil || len(array(search["items"])) != 251 {
		t.Fatalf("Search: %v %s", err, raw(search))
	}
	if !strings.Contains(string(raw(object(array(search["items"])[0])["value"])), `"info":{"z":1,"a":2}`) {
		t.Fatal("Search lost information field order")
	}
	observation, err := app.database.observation(ctx, &dataset, 1, nil)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw(observation)), `"info":{"z":1,"a":2}`) {
		t.Fatal("Snapshot lost information field order")
	}
}
func TestScriptCancellationAndDependencies(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := script.New(resources)
	defer engine.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Millisecond)
	defer cancel()
	started := time.Now()
	_, err := engine.Run(ctx, "evaluate", Object{"script": "while(true){}"}, t.TempDir(), script.Host{})
	if err == nil || time.Since(started) > time.Second {
		t.Fatalf("CPU cancellation failed: %v", err)
	}
	directory := filepath.Join(t.TempDir(), "scripts # %")
	if err := os.MkdirAll(directory, 0700); err != nil {
		t.Fatal(err)
	}
	entry := filepath.Join(directory, "index.js")
	dependency := filepath.Join(directory, "data.js")
	os.WriteFile(entry, []byte(`import data from './data.js';export default()=>data`), 0600)
	os.WriteFile(dependency, []byte(`export default {value:1}`), 0600)
	run := func() script.Result {
		result, err := engine.Run(context.Background(), "loadWidget", Object{"module": entry, "exportName": "default", "context": Object{}}, directory, script.Host{})
		if err != nil {
			t.Fatal(err)
		}
		return result
	}
	first := run()
	if len(first.Dependencies) != 2 {
		t.Fatalf("Dependency tracking: %v", first.Dependencies)
	}
	os.WriteFile(dependency, []byte(`export default {value:2}`), 0600)
	second := run()
	if string(second.Value) != `{"value":2}` || first.Dependencies[dependency] == second.Dependencies[dependency] {
		t.Fatalf("Changed import reused: %s", second.Value)
	}
}
func TestRSSNativeXMLDecoding(t *testing.T) {
	for _, test := range []struct {
		name string
		xml  []byte
	}{{"utf8", []byte(`<rss><channel><title>001</title><item><title>Café</title><link>https://example.test/post?x=1&amp;y=2</link></item></channel></rss>`)}, {"latin1", []byte("<?xml version=\"1.0\" encoding=\"iso-8859-1\"?><rss><channel><item><title>Caf\xe9</title><link>https://example.test/post</link></item></channel></rss>")}} {
		t.Run(test.name, func(t *testing.T) {
			source := Object{"title": "RSS", "color": "orange", "feeds": []any{Object{"id": "feed", "network": testNetwork("https://example.test", networkExtensionFetch), "loader": Object{"type": "rss", "url": "https://example.test/feed"}}}}
			result, err := testSourceLoad(context.Background(), nil, Object{"sourceId": "rss", "feedKey": "feed", "source": source, "params": Object{}}, t.TempDir(), script.Host{RSS: parseRSS, Fetch: requestpolicy.Standard(func(request *http.Request) (*http.Response, error) {
				return testHTTPResponse("https://example.test/feed", 200, test.xml), nil
			})})
			if err != nil {
				t.Fatal(err)
			}
			load, err := finalizeFeedCollection(context.Background(), nil, Object{}, result.Data)
			if err != nil || len(load.Result.Items) != 1 || feedText(object(load.Result.Items[0])["title"]) != "Café" {
				t.Fatalf("RSS result: %s, %v", raw(load), err)
			}
		})
	}
}
func TestHostedWebDevelopmentPreflight(t *testing.T) {
	for _, test := range []struct {
		origin     string
		production bool
		want       int
	}{
		{"http://localhost:7333", false, http.StatusNoContent},
		{"http://localhost:7333", true, http.StatusForbidden},
		{"http://127.0.0.1:7333", false, http.StatusForbidden},
		{"https://web.newsnext.app", true, http.StatusNoContent},
	} {
		w := newWebServer(&Server{Config: Config{Production: test.production}})
		w.port = 7332
		request := httptest.NewRequest(http.MethodOptions, w.URL()+"/api/rpc", nil)
		request.RemoteAddr = "127.0.0.1:1234"
		request.Header.Set("Origin", test.origin)
		request.Header.Set("Access-Control-Request-Method", "POST")
		request.Header.Set("Access-Control-Request-Headers", "content-type, x-newsnext-client, x-newsnext-stream")
		response := httptest.NewRecorder()
		w.ServeHTTP(response, request)
		allowed := response.Header().Get("Access-Control-Allow-Origin")
		if response.Code != test.want || (test.want == http.StatusNoContent && allowed != test.origin) || (test.want == http.StatusForbidden && allowed != "") {
			t.Errorf("origin %q production=%t: got %d, allowed %q", test.origin, test.production, response.Code, allowed)
		}
	}
}

func TestWebHostAndOriginBoundary(t *testing.T) {
	t.Setenv("NEWSNEXT_WEB_PORT", "0")
	t.Setenv("NEWSNEXT_WEB_HOST", "127.0.0.1")
	resources, _ := filepath.Abs("../../dist")
	app, err := Start(Options{
		Root: t.TempDir(), Resources: resources, Create: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	defer app.Close(context.Background())
	authorizeTestDesktop(app, "private")
	local := app.URL()
	lan := strings.Replace(local, "localhost", "192.168.1.3", 1)
	const localPeer, lanPeer = "127.0.0.1:1234", "192.168.1.2:1234"
	cases := []struct {
		name, url, origin, peer, token string
		enabled, disabled              int
	}{
		{"invalid host", "http://evil.test", "", localPeer, "", 403, 403},
		{"invalid origin", local, "https://evil.test", localPeer, "", 403, 403},
		{"unrelated loopback origin", local, "http://127.0.0.1:39999", localPeer, "private", 403, 403},
		{"localhost", local, "", localPeer, "", 200, 403},
		{"LAN", lan, lan, lanPeer, "", 200, 403},
		{"local Web development", local, "http://localhost:7333", localPeer, "", 200, 403},
		{"Web development from LAN", local, "http://localhost:7333", lanPeer, "", 403, 403},
		{"Web development to LAN host", lan, "http://localhost:7333", localPeer, "", 403, 403},
		{"other localhost port", local, "http://localhost:7334", localPeer, "", 403, 403},
		{"hosted Web", lan, "https://web.newsnext.app", lanPeer, "", 200, 403},
		{"retired WebView origin", local, "mygo://localhost", localPeer, "private", 403, 403},
		{"opaque origin", local, "null", localPeer, "private", 403, 403},
		{"native settings", local, "", localPeer, "private", 200, 200},
		{"native token from LAN", lan, "", lanPeer, "private", 200, 403},
	}
	for _, enabled := range []bool{true, false} {
		if !enabled {
			if _, err := app.Call(context.Background(), "app.updateWebAccess", Object{"enabled": false, "lanAccess": false}); err != nil {
				t.Fatal(err)
			}
		}
		for _, test := range cases {
			request := httptest.NewRequest("POST", test.url+"/api/rpc", strings.NewReader(`{"method":"app.state"}`))
			request.RemoteAddr = test.peer
			request.Header.Set("Origin", test.origin)
			request.Header.Set("Content-Type", "application/json")
			request.Header.Set("X-NewsNext-Client", "web")
			if test.token != "" {
				request.Header.Set("Authorization", "Bearer "+test.token)
			}
			response := httptest.NewRecorder()
			app.web.ServeHTTP(response, request)
			want := test.enabled
			if !enabled {
				want = test.disabled
			}
			if response.Code != want {
				t.Errorf("%s with Web enabled=%t: got %d, want %d", test.name, enabled, response.Code, want)
			}
		}
	}
	if localRequest("192.168.1.2:1234", "localhost:80") || localRequest("127.0.0.1:1234", "192.168.1.2:80") {
		t.Fatal("LAN request treated as local")
	}
}
func TestBrowserRadarRequiresTicket(t *testing.T) {
	t.Setenv("NEWSNEXT_WEB_PORT", "0")
	t.Setenv("NEWSNEXT_WEB_HOST", "127.0.0.1")
	app, err := Start(Options{Root: t.TempDir(), Create: true})
	if err != nil {
		t.Fatal(err)
	}
	defer app.Close(context.Background())
	invoke := func(origin, remote string, input Object) *httptest.ResponseRecorder {
		request := httptest.NewRequest("POST", app.URL()+"/api/radar", bytes.NewReader(raw(input)))
		request.RemoteAddr = remote
		request.Header.Set("Origin", origin)
		request.Header.Set("X-NewsNext-Client", "web")
		request.Header.Set("Content-Type", "application/json")
		response := httptest.NewRecorder()
		app.web.ServeHTTP(response, request)
		return response
	}
	authorizeTestDesktop(app, "native")
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	desktop, _ := openApplicationStream(t, ctx, app, http.Header{"Authorization": {"Bearer native"}})
	issuer := connectAccount(t, app, "originating-browser", "work")
	_, err = app.browserRPC(t.Context(), "browser.openRadar", issuer.client, Object{"tabId": 7, "url": "https://example.test/"})
	if err != nil {
		t.Fatal(err)
	}
	launch := object(desktop("radar.open").Payload)
	ticket := text(launch["ticket"])
	if launch["origin"] != app.URL() || ticket == "" {
		t.Fatalf("Invalid browser launch: %v", launch)
	}
	const loopback, lan = "127.0.0.1:1234", "192.168.1.2:1234"
	input := Object{"ticket": ticket}
	for _, response := range []*httptest.ResponseRecorder{
		invoke(app.URL(), lan, input),
		invoke("", loopback, input),
		invoke("https://web.newsnext.app", loopback, input),
	} {
		if response.Code < 400 {
			t.Fatalf("Unscoped discovery returned %d", response.Code)
		}
	}
	if response := invoke(app.URL(), loopback, input); response.Code != 200 {
		t.Fatalf("Browser discovery failed: %d %s", response.Code, response.Body)
	}
	if response := invoke(app.URL(), loopback, input); response.Code < 400 {
		t.Fatalf("A completed ticket was reusable: %d", response.Code)
	}
	// A second launch must stay with its issuing session even if the same
	// installation reconnects before the panel consumes its ticket.
	if _, err := app.browserRPC(t.Context(), "browser.openRadar", issuer.client, Object{"tabId": 8, "url": "https://example.test/"}); err != nil {
		t.Fatal(err)
	}
	stale := object(desktop("radar.open").Payload)
	issuer.client.peer.Close()
	connectAccount(t, app, issuer.ID, "new")
	if response := invoke(app.URL(), loopback, Object{"ticket": stale["ticket"]}); !strings.Contains(response.Body.String(), "BROWSER_DISCONNECTED") {
		t.Fatalf("stale Radar ticket: %d %s", response.Code, response.Body)
	}
	if response := invoke(app.URL(), loopback, Object{"feedUrl": "https://example.test/feed"}); response.Code != 400 {
		t.Fatalf("Direct RSS subscription returned %d", response.Code)
	}
	if response := invoke(app.URL(), loopback, Object{"href": "/?add_feed=https://example.test/feed"}); response.Code != 400 {
		t.Fatalf("Retired subscription payload returned %d", response.Code)
	}
	if _, err = app.Call(t.Context(), "app.updateWebAccess", Object{"enabled": false, "lanAccess": false}); err != nil {
		t.Fatal(err)
	}
	if response := invoke(app.URL(), loopback, input); response.Code != 403 {
		t.Fatalf("Disabled Web access returned %d", response.Code)
	}
	request := httptest.NewRequest("GET", app.URL()+"/radar.html", nil)
	request.RemoteAddr = loopback
	response := httptest.NewRecorder()
	app.web.ServeHTTP(response, request)
	if response.Code != http.StatusForbidden {
		t.Fatalf("disabled Radar panel returned %d", response.Code)
	}
}

func TestCollectionPolicy(t *testing.T) {
	p := newPolicy()
	p.failed(fail("NETWORK_ERROR", "offline"))
	if p.Retry != 120000 || p.Outcome == nil || *p.Outcome != "error" {
		t.Fatal("Retry policy")
	}
	p.failed(fail("BROWSER_PERMISSION_DENIED", "denied"))
	if p.Retry != 60000 || p.Next < now()+599000 {
		t.Fatal("Systemic backoff")
	}
	p.cached()
	if p.Next < now()+59000 {
		t.Fatal("Cached protection policy")
	}
}
func TestEventBackpressure(t *testing.T) {
	bus := eventBus{}
	events, cancel := bus.subscribe()
	defer cancel()
	for range 100 {
		bus.publish(Event{Name: "state", Payload: Object{}})
	}
	for range events {
	}
	bus.close()
}
func TestWidgetSnapshotAndReload(t *testing.T) {
	t.Setenv("NEWSNEXT_WEB_PORT", "0")
	root := t.TempDir()
	resources, _ := filepath.Abs("../../dist")
	directory := filepath.Join(root, "widgets/example")
	os.MkdirAll(directory, 0700)
	writePrivate(filepath.Join(directory, "widget.json"), Object{"title": "Example", "view": Object{"preset": "live-card", "query": "feed"}, "loader": Object{"type": "history", "queries": Object{"feed": Object{"type": "file", "path": "data.json"}}}})
	writePrivate(filepath.Join(directory, "data.json"), Object{"items": []any{Object{"title": "First", "url": "/first"}}})
	app, err := Start(Options{Root: root, Resources: resources, Create: true})
	if err != nil {
		t.Fatal(err)
	}
	defer app.Close(context.Background())
	first, err := app.widgets.execute(context.Background(), widgetDataRequest{widgetID: "example"})
	if err != nil {
		t.Fatal(err)
	}
	same, err := app.widgets.execute(context.Background(), widgetDataRequest{widgetID: "example", trigger: "visible"})
	if err != nil || canonical(first) != canonical(same) {
		t.Fatalf("Widget protection changed result: %v %s %s", err, raw(first), raw(same))
	}
	for _, method := range []string{"widgets.readSnapshot", "widgets.data"} {
		value, err := app.widgetCall(context.Background(), Object{"version": 1, "method": method, "widgetId": "example", "cardIds": []string{}, "params": Object{}})
		if err != nil || len(array(value)) != 1 || !strings.Contains(string(raw(value)), "First") {
			t.Fatalf("Widget SDK %s failed: %v %s", method, err, raw(value))
		}
	}
	if _, err := app.widgetCall(context.Background(), Object{"version": 1, "method": "widgets.create", "widgetId": "blocked"}); err == nil || errorValue(err).Code != "FORBIDDEN" {
		t.Fatalf("Widget SDK permitted a Widget mutation: %v", err)
	}
	writePrivate(filepath.Join(directory, "data.json"), Object{"items": []any{Object{"title": "Second", "url": "/second"}}})
	saved, err := app.widgets.execute(context.Background(), widgetDataRequest{widgetID: "example", snapshot: true})
	if err != nil || !strings.Contains(string(raw(saved)), "First") {
		t.Fatalf("Stale snapshot moved: %v", err)
	}
	second, err := app.widgets.execute(context.Background(), widgetDataRequest{widgetID: "example"})
	if err != nil || !strings.Contains(string(raw(second)), "Second") {
		t.Fatalf("Changed file not refreshed: %v %s", err, raw(second))
	}
}

func TestBrowserSelectionCancelsCapturedExecution(t *testing.T) {
	t.Setenv("NEWSNEXT_WEB_PORT", "0")
	resources, _ := filepath.Abs("../../dist")
	app, err := Start(Options{Root: t.TempDir(), Resources: resources, Create: true})
	if err != nil {
		t.Fatal(err)
	}
	defer app.Close(context.Background())
	handler := func(ctx context.Context, _ string, _ Object) (any, error) { <-ctx.Done(); return nil, ctx.Err() }
	one := connectTestBrowser(t, app, "one", handler)
	connectTestBrowser(t, app, "two", handler)
	manager := app.browsers
	if manager.status()["defaultBrowserConnectionId"] != "one" {
		t.Fatal("New browser replaced selection")
	}
	lease := manager.Capture("")
	finished := make(chan error, 1)
	go func() {
		_, err := manager.Execute(context.Background(), Object{"name": "browser.rules", "input": Object{"rules": []any{}}}, lease)
		finished <- err
	}()
	for !lease.Used.Load() {
		time.Sleep(time.Millisecond)
	}
	if _, err := manager.Select("two"); err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-finished:
		if errorValue(err).Code != "BROWSER_CHANGED" {
			t.Fatalf("Stale browser result: %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("Selection did not cancel execution")
	}
	one.peer.Close()
	if manager.status()["defaultBrowserConnectionId"] != "two" {
		t.Fatal("Unselected disconnect changed selection")
	}
}
