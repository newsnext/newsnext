package server

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
)

func TestBuiltinRSSIsAvailableWithoutConfigurationAndHiddenFromSourceDiscovery(t *testing.T) {
	cat := testCatalog(t)
	ctx := context.Background()
	app := &Server{catalog: cat, workspace: &Workspace{}}
	if err := cat.Refresh(ctx); err != nil {
		t.Fatal(err)
	}
	feed, err := app.resolveFeed(ctx, "rss:feed")
	if err != nil || feed == nil {
		t.Fatalf("built-in RSS did not resolve: %v", err)
	}
	if text(object(feed["source"])["title"]) != "RSS" || number(feed["version"]) != 3 {
		t.Fatalf("unexpected RSS descriptor: %s", raw(feed))
	}
	if cat.SourceCount() != 0 || len(cat.Feeds()) != 0 {
		t.Fatal("built-in RSS appeared as an authored Source or Feed")
	}
	for _, name := range []string{"source.list", "feed.list"} {
		result, err := app.dispatch(ctx, name, Object{})
		if err != nil || len(array(result)) != 0 {
			t.Fatalf("RSS appeared in %s: %s, %v", name, raw(result), err)
		}
	}
	result, err := app.applicationCall(ctx, "app.feedCatalog", Object{})
	entries, ok := result.([]Object)
	if err != nil || !ok || len(entries) != 1 || entries[0]["id"] != rssFeedID || object(object(entries[0]["params"])["url"])["required"] != true {
		t.Fatalf("missing RSS with required URL in LiveCard picker: %s, %v", raw(result), err)
	}
	defaults, err := normalizeFeedParams(ctx, entries[0], nil)
	if err != nil || defaults["url"] != rssDefaultURL || defaults["type"] != "auto" {
		t.Fatalf("unexpected RSS picker defaults: %v, %v", defaults, err)
	}
	if _, err := app.dispatch(ctx, "source.get", Object{"sourceId": "rss"}); err == nil {
		t.Fatal("built-in RSS must not resolve as a Source")
	}
	if cat.Source("rss") != nil {
		t.Fatal("RSS entered Source discovery")
	}
	workspace, err := openWorkspace(cat.config.Root, false, func(Event) {})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { workspace.Close() })
	app.workspace = workspace
	imported, err := app.importOPML(ctx, `<opml version="2.0"><body><outline title="Example" xmlUrl="https://example.test/feed"/><outline xmlUrl="https://example.test/untitled"/></body></opml>`)
	if err != nil {
		t.Fatalf("OPML import without configured Sources failed: %v", err)
	}
	cards := array(object(object(imported)["nowLayer"])["liveCards"])
	if len(cards) != 2 || object(object(cards[0])["params"])["url"] != "https://example.test/untitled" || object(object(cards[1])["params"])["url"] != "https://example.test/feed" {
		t.Fatalf("Unexpected OPML order: %s", raw(cards))
	}
	state := workspace.Read()
	if len(state.Data.LiveCards) != 2 {
		t.Fatal("OPML import did not create both RSS cards")
	}
	for _, card := range state.Data.LiveCards {
		address := text(object(card.Patch["params"])["url"])
		if card.BrowserConnectionID != "" {
			t.Fatal("OPML imports must follow the default extension")
		}
		if card.FeedID != rssFeedID || (address != "https://example.test/feed" && address != "https://example.test/untitled") {
			t.Fatalf("OPML import lost the RSS identity or URL: %s", raw(card))
		}
		if address == "https://example.test/feed" && feedText(card.Metadata["title"]) != "Example" {
			t.Fatal("OPML import lost the saved subscription title")
		}
		if address == "https://example.test/untitled" && card.Metadata != nil {
			t.Fatal("Untitled OPML feeds must not store empty title overrides")
		}
	}

}

func TestBuiltinRSSCannotBeOverriddenByConfiguration(t *testing.T) {
	cat := testCatalog(t)
	for path, body := range map[string]string{
		filepath.Join(cat.config.Sources, "rss.json"): `{"invalid":true}`,
	} {
		if err := os.WriteFile(path, []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := cat.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	source, err := cat.Resolve(context.Background(), "rss")
	if err != nil || source != nil || cat.SourceCount() != 0 {
		t.Fatalf("configuration replaced built-in RSS: %v", err)
	}

}

// No browser runtime, script engine or Source catalog is available.
func builtinRSSTestServer(t *testing.T) *Server {
	t.Helper()
	service := workspaceTestServer(t)
	ctx, cancel := context.WithCancel(context.Background())
	database, err := openDatabase(filepath.Join(t.TempDir(), "history.db"), false, true)
	if err != nil {
		cancel()
		t.Fatal(err)
	}
	service.ctx, service.database, service.catalog = ctx, database, &catalog{}
	service.rssClient = &http.Client{Transport: http.DefaultTransport}
	t.Cleanup(func() { cancel(); service.loads.wait(); database.Close() })
	return service
}

func TestBuiltinRSSLoadsAndCachesWithoutBrowserOrScriptEngine(t *testing.T) {
	service := builtinRSSTestServer(t)
	workspace := service.workspace
	var requests atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/feed" {
			http.Redirect(w, r, "/news/feed", http.StatusFound)
			return
		}
		requests.Add(1)
		fmt.Fprintf(w, `<rss><channel><title>Example</title><link>http://%s/</link><item><title>Post</title><link>http://%s/post</link><description><![CDATA[<p><a href="/details">Details</a></p>]]></description></item></channel></rss>`, r.Host, r.Host)
	}))
	defer upstream.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	params := Object{"url": upstream.URL + "/feed"}
	first, err := service.loadFeed(ctx, rssFeedID, params, "", nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(first.Result.Items) != 1 || text(first.Result.Feed["id"]) != rssFeedID || len(array(first.Result.Metadata["title"])) == 0 {
		t.Fatalf("RSS result missing Feed identity, items or metadata: %s", raw(first))
	}
	item := Object{}
	if err := json.Unmarshal(first.Result.Items[0], &item); err != nil {
		t.Fatal(err)
	}
	if markdown := text(object(item["content"])["markdown"]); !strings.Contains(markdown, "[Details]("+upstream.URL+"/details)") {
		t.Fatalf("RSS HTML did not pass through Go Markdown conversion: %s", raw(item))
	}
	second, err := service.loadFeed(ctx, rssFeedID, params, "", &BrowserLease{ID: "unrelated", Revision: "changed"})
	if err != nil || !second.FetchProtected || requests.Load() != 1 {
		t.Fatalf("RSS cache reuse failed: %v, requests=%d", err, requests.Load())
	}
	created, err := service.dispatch(ctx, "liveCard.create", Object{"boardId": workspace.Read().Data.BoardOrder[0], "feedId": rssFeedID, "params": params})
	if err != nil {
		t.Fatal(err)
	}
	cardID := text(object(created)["id"])
	before, err := service.readCard(ctx, cardID)
	if err != nil || before.Feed["id"] != rssFeedID {
		t.Fatalf("RSS snapshot read tried lazy Source resolution: %v, %s", err, raw(before))
	}
	if _, err := service.loadCard(ctx, cardID); err != nil {
		t.Fatalf("RSS card load failed without a Source or VM: %v", err)
	}
	after, err := service.readCard(ctx, cardID)
	if err != nil || after.Content == nil || requests.Load() != 1 {
		t.Fatalf("RSS snapshot persistence or cache reuse failed: %v, %s", err, raw(after))
	}
	summaries, err := service.cardSummaries(ctx, []string{cardID})
	if err != nil || len(summaries) != 1 || summaries[0].DefinitionStatus != "available" {
		t.Fatalf("RSS summary requires a Source or VM: %v, %s", err, raw(summaries))
	}
	result, err := service.dispatch(ctx, "feed.debug", Object{"feedId": rssFeedID, "params": params})
	if err != nil {
		t.Fatalf("RSS developer execution requires a browser or VM: %v", err)
	}
	if err := validateOutput("feed.debug", jsonValue(result)); err != nil {
		t.Fatal(err)
	}
	fetches := result.(*feedDebugResult).Fetches
	if len(fetches) != 1 || object(fetches[0])["transport"] != networkDirect || object(fetches[0])["complete"] != true || object(fetches[0])["browserConnectionId"] != nil {
		t.Fatalf("RSS diagnostics must describe native HTTP: %s", raw(fetches))
	}
	beforeRequests := requests.Load()
	if _, err := service.loadFeed(ctx, rssFeedID, Object{"url": " "}, "", nil); err == nil || requests.Load() != beforeRequests {
		t.Fatal("RSS accepted an explicitly blank URL")
	}
}

func TestBuiltinRSSRetriesAndCancelsInGo(t *testing.T) {
	service := builtinRSSTestServer(t)
	var requests atomic.Int32
	started := make(chan struct{}, 1)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/cancel" {
			started <- struct{}{}
			<-r.Context().Done()
			return
		}
		if requests.Add(1) == 1 {
			w.Header().Set("Retry-After", "0")
			w.WriteHeader(503)
			return
		}
		fmt.Fprintf(w, `{"version":"https://jsonfeed.org/version/1.1","title":"Example","items":[{"title":"Post","url":"http://%s/post","content_text":"Text"}]}`, r.Host)
	}))
	defer upstream.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if _, err := service.executeBuiltinRSS(ctx, Object{"url": upstream.URL + "/feed"}, nil, nil, nil); err != nil || requests.Load() != 2 {
		t.Fatalf("RSS retry failed: %v, requests=%d", err, requests.Load())
	}
	canceled, stop := context.WithCancel(ctx)
	defer stop()
	done := make(chan error, 1)
	go func() {
		_, err := service.executeBuiltinRSS(canceled, Object{"url": upstream.URL + "/cancel"}, nil, nil, nil)
		done <- err
	}()
	select {
	case <-started:
	case <-ctx.Done():
		t.Fatal("RSS request did not start")
	}
	stop()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("RSS ignored cancellation: %v", err)
		}
	case <-ctx.Done():
		t.Fatal("RSS cancellation blocked")
	}
}

func TestBuiltinRSSDoesNotSerializeRequestsByHostname(t *testing.T) {
	service := builtinRSSTestServer(t)
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	started := make(chan struct{}, 2)
	release := make(chan struct{})
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		started <- struct{}{}
		select {
		case <-release:
			fmt.Fprint(w, `<rss><channel><item><title>Post</title><link>https://example.com/post</link></item></channel></rss>`)
		case <-r.Context().Done():
		}
	}))
	defer upstream.Close()
	done := make(chan error, 2)
	for range 2 {
		go func() {
			_, err := service.executeBuiltinRSS(ctx, Object{"url": upstream.URL + "/feed"}, nil, nil, nil)
			done <- err
		}()
	}
	for range 2 {
		select {
		case <-started:
		case <-ctx.Done():
			t.Fatal("RSS requests to one hostname were serialized")
		}
	}
	close(release)
	for range 2 {
		if err := <-done; err != nil {
			t.Fatal(err)
		}
	}
}

func TestRSSNetworkWithoutSources(t *testing.T) {
	t.Setenv("NEWSNEXT_WEB_PORT", "0")
	root := t.TempDir()
	resources, _ := filepath.Abs("../../dist")
	config := `{
  "network":[{"host":"forum.test","path":"/forum.php","transport":"extension.fetch","credentials":"include"}]
 }`
	if err := os.WriteFile(filepath.Join(root, "rss.json"), []byte(config), 0600); err != nil {
		t.Fatal(err)
	}
	app, err := Start(Options{Root: root, Resources: resources, Create: true})
	if err != nil {
		t.Fatal(err)
	}
	defer app.Close(context.Background())
	ctx := t.Context()
	const endpoint = "https://forum.test/forum.php?mod=rss&fid=563&auth=0"
	params := Object{"url": endpoint}
	routes := func(url string) []any {
		descriptor := bindingAction(t, app, "feed.get", Object{"feedId": rssFeedID, "params": Object{"url": url}})
		return array(jsonValueForSchema(descriptor["network"]))
	}
	if network := routes(endpoint); len(network) != 1 || object(network[0])["transport"] != "extension.fetch" || object(network[0])["credentials"] != "include" {
		t.Fatalf("Missing subscription permissions: %s", raw(network))
	}
	if len(routes("https://forum.test/other")) != 0 || len(routes("invalid")) != 0 {
		t.Fatal("Only matching subscriptions should show extension permissions")
	}
	if _, required := app.collectionFeed(Card{FeedID: rssFeedID, Patch: Object{"params": params}}); !required {
		t.Fatal("Credentialed subscription should pause when offline")
	}
	for _, address := range []string{"http://forum.test/forum.php", "https://forum.test/other", "https://forum.test.evil.test/forum.php", rssDefaultURL} {
		if _, required := app.collectionFeed(Card{FeedID: rssFeedID, Patch: Object{"params": Object{"url": address}}}); required {
			t.Fatalf("Unrelated URL %s required a browser", address)
		}
	}
	if _, err := app.loadFeed(ctx, rssFeedID, params, "", nil); err == nil || errorValue(err).Code != "BROWSER_DISCONNECTED" {
		t.Fatalf("Offline: %v", err)
	}
	var calls atomic.Int32
	connectTestBrowser(t, app, "forum-browser", func(_ context.Context, name string, input Object) (any, error) {
		address := text(input["url"])
		if name != "browser.fetch" || input["credentials"] != "include" || input["redirect"] != "error" || !strings.HasPrefix(address, endpoint) {
			return nil, fmt.Errorf("Unexpected fetch: %s %s", name, raw(input))
		}
		calls.Add(1)
		if address != endpoint {
			body := "<html>Sign in</html>"
			if strings.HasSuffix(address, "&missing=1") {
				body = "Specified forum not found"
			}
			response := testHTTPResponse(address, 200, []byte(body))
			response.Header.Set("Content-Type", "text/html; charset=UTF-8")
			return response, nil
		}
		return testHTTPResponse(address, 200, []byte(`<rss version="2.0"><channel><title>Forum</title><item><title>Post</title><link>https://forum.test/post</link></item></channel></rss>`)), nil
	})
	for i := 0; i < 2; i++ {
		load, err := app.loadFeed(ctx, rssFeedID, params, "", nil)
		if err != nil || len(load.Result.Items) != 1 || calls.Load() != 1 {
			t.Fatalf("Browser RSS: %v, %d requests", err, calls.Load())
		}
	}
	_, err = app.loadFeed(ctx, rssFeedID, Object{"url": endpoint + "&login=1"}, "", nil)
	if err == nil || errorValue(err).Code != "FEED_LOGIN_REQUIRED" {
		t.Fatalf("Login: %v", err)
	}

	_, err = app.loadFeed(ctx, rssFeedID, Object{"url": endpoint + "&missing=1"}, "", nil)
	if err == nil || errorValue(err).Code == "FEED_LOGIN_REQUIRED" {
		t.Fatalf("Plain text error misidentified as login page: %v", err)
	}
	board := app.workspace.Read().Data.BoardOrder[0]
	bindingAction(t, app, "board.update", Object{"boardId": board, "autoCollection": Object{"enabled": false, "intervalMs": 60000}})
	created := bindingAction(t, app, "liveCard.create", Object{"boardId": board, "feedId": rssFeedID, "params": params})
	card := Object{"cardId": created["id"]}
	assertSubscription := func(url string) {
		t.Helper()
		state := bindingAction(t, app, "liveCard.load", card)
		if !strings.Contains(string(raw(state["content"])), url) {
			t.Fatalf("RSS expected %s, got %s", url, raw(state["content"]))
		}
	}
	assertSubscription("https://forum.test/post")
	connectTestBrowser(t, app, "other-browser", func(_ context.Context, name string, input Object) (any, error) {
		if name != "browser.fetch" || input["url"] != endpoint {
			return nil, fmt.Errorf("Unexpected second browser fetch")
		}
		return testHTTPResponse(endpoint, 200, []byte(`<rss version="2.0"><channel><title>Forum</title><item><title>Other</title><link>https://forum.test/other</link></item></channel></rss>`)), nil
	})
	if _, err := app.browsers.Select("other-browser"); err != nil {
		t.Fatal(err)
	}
	load, err := app.loadFeed(ctx, rssFeedID, params, "", nil)
	if err != nil || len(load.Result.Items) != 1 || !strings.Contains(string(load.Result.Items[0]), "https://forum.test/other") {
		t.Fatalf("RSS reused a different browser's cache: %s %v", raw(load), err)
	}
	assertSubscription("https://forum.test/other")
	bindingAction(t, app, "liveCard.configure", Object{"cardId": created["id"], "browserConnectionId": "forum-browser"})
	assertSubscription("https://forum.test/post")
}

func TestRSSConfigRejectsInvalidRules(t *testing.T) {
	cat := testCatalog(t)
	app := &Server{Config: cat.config, ctx: t.Context()}
	for _, config := range []string{
		`{"network":[{"host":"*.forum.test","transport":"extension.fetch","credentials":"include"}]}`,
		`{"network":[{"host":"forum.test","transport":"unsupported"}]}`,
		`{"network":[{"host":"forum.test","transport":"extension.render"}]}`,
		`{"radar":[]}`,
		`{"feeds":[]}`,
	} {
		if err := os.WriteFile(filepath.Join(app.Config.Root, "rss.json"), []byte(config), 0600); err != nil {
			t.Fatal(err)
		}
		if err := app.loadRSSConfig(); err == nil {
			t.Fatalf("Accepted invalid rss.json: %s", config)
		}
	}
}

func TestRSSModeUsesOneResponseAndKeepsAutomaticChoice(t *testing.T) {
	service := builtinRSSTestServer(t)
	ctx := t.Context()
	var requests atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// One out-of-order pair out of ten is exactly 90% newest first.
		dates := []int{1, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2}
		if requests.Add(1) > 1 {
			dates = []int{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11}
		}
		fmt.Fprint(w, "<feed>")
		for i, day := range dates {
			fmt.Fprintf(w, `<entry><title>%d</title><link href="https://example.org/%d"/><published>2026-01-%02dT00:00:00Z</published><updated>2026-02-%02dT00:00:00Z</updated></entry>`, day, day, day, 20-i)
		}
		fmt.Fprint(w, "</feed>")
	}))
	defer upstream.Close()
	subscribe := func(mode string) string {
		params := Object{"url": upstream.URL}
		if mode != "" {
			params["type"] = mode
		}
		card := bindingAction(t, service, "liveCard.create", Object{"boardId": service.workspace.Read().Data.BoardOrder[0], "feedId": rssFeedID, "params": params})
		return text(card["id"])
	}
	check := func(id, kind, first string) {
		t.Helper()
		state, err := service.loadCard(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		content := state.Content
		entries := content.Items
		if content.Kind != kind || len(entries) != 11 || feedText(object(entries[0].Value)["title"]) != first {
			t.Fatalf("wanted %s with %s first, got %s", kind, first, raw(content))
		}
		if kind == "timeline" {
			for i, entry := range entries {
				if feedText(object(entry.Value)["title"]) != fmt.Sprint(11-i) {
					t.Fatalf("timeline item %d out of order: %s", i, entry.Value)
				}
			}
		}
	}
	automatic := subscribe("")
	check(automatic, "timeline", "11")
	check(subscribe("ranking"), "ranking", "1")
	check(subscribe("list"), "list", "1")
	check(subscribe("timeline"), "timeline", "11")
	if requests.Load() != 1 {
		t.Fatalf("modes made %d requests", requests.Load())
	}
	service.invalidateFeedRequests()
	// A newly created card with no snapshot can recover the choice from history.
	check(subscribe("auto"), "timeline", "11")
	check(automatic, "timeline", "11")
	if requests.Load() != 2 {
		t.Fatal(requests.Load())
	}
	// A different URL has no history and starts with the now ascending response.
	load, err := service.loadFeed(ctx, rssFeedID, Object{"url": upstream.URL + "/other"}, "", nil)
	if err != nil || load.Result.Metadata["type"] != "list" {
		t.Fatal(err, load.Result.Metadata)
	}
	if _, err := service.loadFeed(ctx, rssFeedID, Object{"url": upstream.URL, "type": "invalid"}, "", nil); err == nil {
		t.Fatal("unsupported mode accepted")
	}
}

func TestRSSAutomaticDates(t *testing.T) {
	for _, tc := range []struct {
		dates []int
		want  string
	}{
		{nil, "list"}, {[]int{-1, -1}, "list"}, {[]int{3, -1, 1}, "list"}, {[]int{1, 2, 3, 4, 5}, "list"},
		{[]int{5, 4, -1, 2, 1}, "timeline"}, {[]int{1, 5, 4, 3, 2}, "list"}, {[]int{3, 3, 1}, "timeline"},
		{[]int{1, 10, 9, 8, 7, 6, 5, 4, 3, 2}, "list"},         // 8/9, just below 90%.
		{[]int{1, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2}, "timeline"}, // 9/10.
		{[]int{1, -1, 10, 9, 8, 7, 6, 5, 4, 3, 2}, "list"},     // Missing dates do not mask a jump.
		{[]int{12, 10, 11, 9, 8, 7, 6, 5, 4, 3, 2, 1}, "timeline"},
	} {
		var items []json.RawMessage
		for _, date := range tc.dates {
			item := Object{}
			if date >= 0 {
				item["publishedAt"] = date
			}
			items = append(items, raw(item))
		}
		if got := inferRSSType(items); got != tc.want {
			t.Errorf("%v: got %s", tc.dates, got)
		}
	}
}
