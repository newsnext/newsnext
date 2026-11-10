package server

import (
	"context"
	"encoding/json"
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
			_, err := workspace.Mutate(func(state *State) (any, error) {
				return mutateData(&state.Data, "board.create", Object{"name": "Concurrent"}, nil)
			})
			if err != nil {
				t.Error(err)
			}
		})
	}
	workers.Wait()
	if state := workspace.Read(); state.Revision != 20 || len(state.Data.BoardOrder) != 21 {
		t.Fatal("Concurrent mutation was lost")
	}
	before, _ := os.ReadFile(filepath.Join(root, "workspace.json"))
	_, err = workspace.Mutate(func(state *State) (any, error) { state.Data.BoardOrder = []string{boardID}; return nil, nil })
	if err == nil {
		t.Fatal("Invalid Workspace accepted")
	}
	after, _ := os.ReadFile(filepath.Join(root, "workspace.json"))
	if string(before) != string(after) {
		t.Fatal("Failed mutation changed disk state")
	}
	if _, err := openWorkspace(root, true, nil); err != nil {
		t.Fatal(err)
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
	page, err := app.database.QueryHistory(ctx, Object{"type": "datasets"})
	if err != nil {
		t.Fatal(err)
	}
	dataset := object(page)["datasets"].([]Dataset)[0]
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
	search, err := app.database.Search(ctx, []scopedCard{{"a", Card{FeedID: "test:feed", HistoryScopeID: "daemon", Patch: Object{}}}}, Object{"keyword": "新闻", "limit": 500, "descending": true})
	if err != nil || len(array(search["items"])) != 251 {
		t.Fatalf("Search: %v %s", err, raw(search))
	}
	if !strings.Contains(string(raw(object(array(search["items"])[0])["value"])), `"info":{"z":1,"a":2}`) {
		t.Fatal("Search lost information field order")
	}
	observation, err := app.database.observation(ctx, dataset.ID, 1)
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
	_, err := engine.Run(ctx, "execute", Object{"kind": "eval", "script": "while(true){}"}, t.TempDir(), script.Host{}, nil, parseXML)
	if err == nil || time.Since(started) > time.Second {
		t.Fatalf("CPU cancellation failed: %v", err)
	}
	directory := filepath.Join(t.TempDir(), "scripts # %")
	if err := os.MkdirAll(directory, 0700); err != nil {
		t.Fatal(err)
	}
	entry := filepath.Join(directory, "index.mjs")
	dependency := filepath.Join(directory, "data.json")
	os.WriteFile(entry, []byte(`import data from './data.json' with {type:'json'};export default()=>data`), 0600)
	os.WriteFile(dependency, []byte(`{"value":1}`), 0600)
	run := func() script.Result {
		result, err := engine.Run(context.Background(), "execute", Object{"kind": "action", "entry": entry}, directory, script.Host{}, nil, parseXML)
		if err != nil {
			t.Fatal(err)
		}
		return result
	}
	first := run()
	if len(first.Dependencies) != 2 {
		t.Fatalf("Dependency tracking: %v", first.Dependencies)
	}
	os.WriteFile(dependency, []byte(`{"value":2}`), 0600)
	second := run()
	if string(second.Value) != `{"value":2}` || first.Dependencies[dependency] == second.Dependencies[dependency] {
		t.Fatalf("Changed import reused: %s", second.Value)
	}
}
func TestRSSNativeXMLHost(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := script.New(resources)
	defer engine.Close()
	for _, test := range []struct {
		name string
		xml  []byte
	}{{"utf8", []byte(`<rss><channel><title>001</title><item><title>Café</title><link>https://example.test/post?x=1&amp;y=2</link></item></channel></rss>`)}, {"latin1", []byte("<?xml version=\"1.0\" encoding=\"iso-8859-1\"?><rss><channel><item><title>Caf\xe9</title><link>https://example.test/post</link></item></channel></rss>")}} {
		t.Run(test.name, func(t *testing.T) {
			source := Object{"title": "RSS", "color": "orange", "feeds": Object{"feed": Object{"capabilities": Object{"network": []string{"*"}}, "loader": Object{"type": "rss", "url": "https://example.test/feed"}}}}
			result, err := engine.Run(context.Background(), "load", Object{"sourceId": "rss", "feedKey": "feed", "source": source, "params": Object{}}, t.TempDir(), script.Host{RSS: parseRSS, Fetch: func(request *http.Request) (*http.Response, error) {
				return testHTTPResponse("https://example.test/feed", 200, test.xml), nil
			}}, nil, parseXML)
			if err != nil {
				t.Fatal(err)
			}
			load, err := finalizeFeedCollection(context.Background(), result.Collected)
			if err != nil || len(load.Result.Items) != 1 || feedText(object(load.Result.Items[0])["title"]) != "Café" {
				t.Fatalf("RSS result: %s, %v", raw(load), err)
			}
		})
	}
}
func TestWebHostAndOriginBoundary(t *testing.T) {
	t.Setenv("NEWSNEXT_WEB_PORT", "0")
	t.Setenv("NEWSNEXT_WEB_HOST", "127.0.0.1")
	resources, _ := filepath.Abs("../../dist")
	var radar RadarConnection
	app, err := Start(Options{
		Root: t.TempDir(), Resources: resources, Create: true, DesktopToken: "private",
		OnOpenRadar: func(connection RadarConnection) error { radar = connection; return nil },
	})
	if err != nil {
		t.Fatal(err)
	}
	defer app.Close(context.Background())
	if err := app.openRadar(Object{"subscription": Object{"feedUrl": "https://example.test/rss"}}); err != nil {
		t.Fatal(err)
	}
	local := app.URL()
	lan := strings.Replace(local, "127.0.0.1", "192.168.1.3", 1)
	const localPeer, lanPeer = "127.0.0.1:1234", "192.168.1.2:1234"
	cases := []struct {
		name, url, origin, peer, token string
		enabled, disabled              int
	}{
		{"invalid host", "http://evil.test", "", localPeer, "", 403, 403},
		{"invalid origin", local, "https://evil.test", localPeer, "", 403, 403},
		{"localhost", local, "", localPeer, "", 200, 403},
		{"LAN", lan, lan, lanPeer, "", 200, 403},
		{"hosted Web", lan, "https://web.newsnext.app", lanPeer, "", 200, 403},
		{"desktop without token", local, "mygo://localhost", localPeer, "", 403, 403},
		{"desktop WebView", local, "mygo://localhost", localPeer, "private", 200, 200},
		{"native settings", local, "", localPeer, "private", 200, 200},
		{"Radar", local, "mygo://localhost", localPeer, radar.Token, 200, 200},
		{"Radar without desktop origin", local, "", localPeer, radar.Token, 403, 403},
		{"Radar from LAN", local, "mygo://localhost", lanPeer, radar.Token, 403, 403},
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
func TestCollectionPolicy(t *testing.T) {
	p := newPolicy()
	p.failed(fail("NETWORK_ERROR", "offline"))
	if p.Retry != 120000 || p.Outcome == nil || *p.Outcome != "error" {
		t.Fatal("Retry policy")
	}
	p.failed(fail("BROWSER_DISCONNECTED", "offline"))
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
func TestInsightSnapshotAndReload(t *testing.T) {
	t.Setenv("NEWSNEXT_WEB_PORT", "0")
	root := t.TempDir()
	resources, _ := filepath.Abs("../../dist")
	directory := filepath.Join(root, "insights/example")
	os.MkdirAll(directory, 0700)
	writePrivate(filepath.Join(directory, "insight.json"), Object{"title": "Example", "view": Object{"preset": "live-card", "query": "feed"}, "data": Object{"queries": Object{"feed": Object{"type": "file", "path": "data.json"}}}})
	writePrivate(filepath.Join(directory, "data.json"), Object{"items": []any{Object{"title": "First"}}})
	app, err := Start(Options{Root: root, Resources: resources, Create: true})
	if err != nil {
		t.Fatal(err)
	}
	defer app.Close(context.Background())
	first, err := app.insights.Data(context.Background(), "example", nil, Object{}, false)
	if err != nil {
		t.Fatal(err)
	}
	same, err := app.insights.Data(context.Background(), "example", nil, Object{}, false)
	if err != nil || canonical(first) != canonical(same) {
		t.Fatalf("Insight protection changed result: %v %s %s", err, raw(first), raw(same))
	}
	for _, method := range []string{"insights.readSnapshot", "insights.data"} {
		value, err := app.widgetCall(context.Background(), Object{"version": 1, "method": method, "insightId": "example", "cardIds": []string{}, "params": Object{}})
		if err != nil || len(array(value)) != 1 || !strings.Contains(string(raw(value)), "First") {
			t.Fatalf("Widget SDK %s failed: %v %s", method, err, raw(value))
		}
	}
	if _, err := app.widgetCall(context.Background(), Object{"version": 1, "method": "insights.create", "insightId": "blocked"}); err == nil || errorValue(err).Code != "FORBIDDEN" {
		t.Fatalf("Widget SDK permitted an Insight mutation: %v", err)
	}
	writePrivate(filepath.Join(directory, "data.json"), Object{"items": []any{Object{"title": "Second"}}})
	saved, err := app.insights.Data(context.Background(), "example", nil, Object{}, true)
	if err != nil || canonical(saved) != canonical(first) {
		t.Fatalf("Stale snapshot moved: %v", err)
	}
	second, err := app.insights.Data(context.Background(), "example", nil, Object{}, false)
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
	if manager.status()["selectedBrowserId"] != "one" {
		t.Fatal("New browser replaced selection")
	}
	lease := manager.Capture()
	finished := make(chan error, 1)
	go func() {
		_, err := manager.Execute(context.Background(), Object{"name": "browser.rules", "input": Object{"rules": []any{}}}, lease, "")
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
	if manager.status()["selectedBrowserId"] != "two" {
		t.Fatal("Unselected disconnect changed selection")
	}
}

func TestNativeCryptoModule(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := script.New(resources)
	defer engine.Close()
	result, err := engine.Run(context.Background(), "execute", Object{"kind": "eval", "script": `const {createHash,createHmac,randomUUID,randomBytes,timingSafeEqual}=await import('node:crypto');return {hash:createHash('sha256').update('te').update('st').digest('hex'),hmac:createHmac('sha256','key').update('test').digest('hex'),uuid:randomUUID().length,random:randomBytes(70000).byteLength,equal:timingSafeEqual(Buffer.from('test'),Buffer.from('test'))}`}, t.TempDir(), script.Host{}, nil, parseXML)
	if err != nil {
		t.Fatal(err)
	}
	value := object(object(result.Value)["result"])
	if value["hash"] != "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08" || value["hmac"] != "02afb56304902c656fcb737cdd03de6205bb6d401da2812efd9b2d36a08af159" || number(value["uuid"]) != 36 || number(value["random"]) != 70000 || value["equal"] != true {
		t.Fatalf("Crypto module: %s", result.Value)
	}
}
