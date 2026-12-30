package server

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/MoeForge/moego/json"
)

func setNewsRules(t *testing.T, s *Server, rules ...any) {
	t.Helper()
	if rules == nil {
		rules = []any{}
	}
	if _, err := s.patchSettings(Object{"general": Object{"blockRules": rules}}); err != nil {
		t.Fatal(err)
	}
}

func testNewsRules(t testing.TB, rules ...any) newsRules {
	t.Helper()
	if rules == nil {
		return newsRules{}
	}
	compiled, err := compileBlockRules(validationWorkspace(2, 0), rules)
	if err != nil {
		t.Fatal(err)
	}
	return compiled
}

func TestNewsBlockFields(t *testing.T) {
	item := Object{"title": []any{" Today ", Object{"name": "SALE ends"}}, "url": "https://example.org/secret", "content": Object{"text": "详情见正文", "markdown": "**折扣**"}, "info": Object{"author": []any{Object{"name": "Ada"}}, "tag": Object{"value": "internal", "text": "Article"}, "hidden": Object{"hidden": true, "value": "secret"}}}
	for _, c := range []struct {
		field, word string
		blocked     bool
	}{
		{"title", "today · sale", true}, {"title", "s.le", false}, {"content", "正文", true}, {"all", "折扣", true}, {"info", "ada", true}, {"info", "article", true}, {"all", "internal", false}, {"all", "secret", false}, {"title", "ada", false},
	} {
		f := testNewsRules(t, Object{"scope": "all", "text": c.word, "field": c.field}).filter("test:news", "", "")
		if f.blocks(item) != c.blocked {
			t.Fatal(c)
		}
	}
	for _, rule := range []Object{
		{"scope": "source", "target": "test"}, {"scope": "feed", "target": "test:news"}, {"scope": "liveCard", "target": "card-0"}, {"scope": "cardTitle", "target": "mArkets"},
	} {
		rule["field"] = "title"
		rule["text"] = "sale"
		rules := testNewsRules(t, rule)
		if !rules.filter("test:news", "card-0", "Daily · Markets").blocks(item) || rules.filter("testing:news", "two", "Sports").blocks(item) {
			t.Fatal(rule)
		}
	}
}

func TestNewsBlockPatterns(t *testing.T) {
	item := Object{"title": []any{"SALE 42"}, "content": Object{"text": "優惠到期", "markdown": "**Discount**"}, "info": Object{"author": Object{"name": "Ada"}}}
	for _, test := range []struct {
		field, pattern string
		want           bool
	}{
		{"title", `^sale\s+\d+$`, true},
		{"title", `^sale\s+\D+$`, false},
		{"title", `(?-i)^sale`, false},
		{"title", `(?-i)^SALE`, true},
		{"info", `^(ada|grace)$`, true},
		{"content", `^優惠(到期|中)$`, true},
		{"content", `\*\*discount\*\*`, true},
		{"all", `^Ada$`, true},
		{"info", `\d+`, false},
	} {
		rules := testNewsRules(t, Object{"scope": "cardTitle", "target": `^Markets? \d+$`, "targetRegex": true, "field": test.field, "text": test.pattern, "regex": true})
		if rules.filter("test:news", "card-0", "MARKET 3").blocks(item) != test.want || rules.filter("test:news", "card-0", "Science").blocks(item) {
			t.Fatal(test)
		}
	}
	mixed := testNewsRules(t, Object{"scope": "all", "field": "title", "text": `s.le`}, Object{"scope": "all", "field": "title", "text": `^Deal\d+`, "regex": true})
	for title, want := range map[string]bool{"SALE": false, "s.le": true, "Deal12": true} {
		if mixed.filter("test:news", "card-0", "Tech").blocks(Object{"title": title}) != want {
			t.Fatal(title)
		}
	}
}

func TestNewsBlockRegexSettings(t *testing.T) {
	s := workspaceTestServer(t)
	rule := func(pattern string, regex bool) Object {
		return Object{"scope": "all", "field": "title", "text": pattern, "regex": regex}
	}
	// Case folding an expression would turn a negated class into its opposite.
	setNewsRules(t, s, rule(`\d`, true), rule(`\D`, true), rule(`\d`, false))
	if len(s.newsRules().entries) != 3 {
		t.Fatal("distinct expressions or literal collapsed")
	}
	setNewsRules(t, s, rule(`^SALE \d+$`, true))
	compiled := s.newsRules().entries[0].pattern
	if _, err := s.patchSettings(Object{"appearance": Object{"fontSize": 18}}); err != nil || s.newsRules().entries[0].pattern != compiled {
		t.Fatal("unrelated setting invalidated the expression", err)
	}
	if _, err := s.patchSettings(Object{"general": Object{"blockRules": []any{rule("[", true)}}}); err == nil || s.newsRules().entries[0].pattern != compiled {
		t.Fatal("invalid edit replaced the previously compiled expression")
	}
	reopened, err := openWorkspace(s.workspace.root, true, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	filter := reopened.rules.filter("test:feed", "", "")
	if !filter.blocks(Object{"title": "sale 123"}) || filter.blocks(Object{"title": "Sale items"}) {
		t.Fatal("saved pattern did not survive restart")
	}
}

func TestNewsBlockCardSnapshotLoadPushAndFeed(t *testing.T) {
	s := builtinRSSTestServer(t)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, "<rss><channel><title>Morning News</title><item><title>First</title><link>https://example.test/1</link></item><item><title>Sale</title><link>https://example.test/2</link></item><item><title>Third</title><link>https://example.test/3</link></item></channel></rss>")
	}))
	defer upstream.Close()
	ctx := t.Context()
	params := Object{"url": upstream.URL}
	created, err := s.Action(ctx, "liveCard.create", Object{"boardId": s.workspace.Read().Data.BoardOrder[0], "feedId": rssFeedID, "patch": Object{"params": params}})
	if err != nil {
		t.Fatal(err)
	}
	id := text(object(created)["cardId"])
	call := func(name string, input Object) Object {
		t.Helper()
		result, err := s.Action(ctx, name, input)
		if err != nil {
			t.Fatal(name, err)
		}
		return jsonValue(result)
	}
	check := func(content Object) {
		t.Helper()
		if len(array(content["items"])) != 2 || strings.Contains(string(raw(content["items"])), "Sale") || number(content["blockedCount"]) != 1 || number(object(array(content["items"])[1])["position"]) != 3 || content["kind"] != "list" {
			t.Fatalf("unexpected projection: %s", raw(content))
		}
	}
	setNewsRules(t, s, Object{"scope": "liveCard", "target": id, "field": "title", "text": "sale"})
	events, cancel := s.Subscribe()
	defer cancel()
	check(object(call("liveCard.load", Object{"cardId": id})["content"]))
	select {
	case event := <-events:
		if event.Name != "liveCard.changed" {
			t.Fatal(event.Name)
		}
		check(object(object(jsonValue(event.Payload)["state"])["content"]))
	default:
		t.Fatal("missing push")
	}
	snapshot := func() Object { return object(call("liveCard.readSnapshot", Object{"cardId": id})["content"]) }
	check(snapshot())
	var datasetID string
	var observedAt int64
	if err := s.database.history.QueryRow("SELECT id,last_observed_at FROM history_datasets").Scan(&datasetID, &observedAt); err != nil {
		t.Fatal(err)
	}
	history, err := s.queryHistory(ctx, Object{"type": "get", "datasetId": datasetID, "observedAt": observedAt})
	if err != nil || len(array(object(history["observation"])["items"])) != 2 {
		t.Fatal("card rule missing from its history", history, err)
	}
	feed := func() Object {
		return object(call("feed.load", Object{"feedId": rssFeedID, "params": params})["result"])
	}
	if len(array(feed()["items"])) != 3 {
		t.Fatal("card rule leaked into standalone feed")
	}
	setNewsRules(t, s, Object{"scope": "feed", "target": rssFeedID, "field": "title", "text": "sale"})
	check(feed())
	check(snapshot())
	setNewsRules(t, s, Object{"scope": "cardTitle", "target": "^morning (news|report)$", "targetRegex": true, "field": "title", "text": "^s.le$", "regex": true})
	check(snapshot())
	setNewsRules(t, s, Object{"scope": "all", "field": "title", "text": "s"}, Object{"scope": "all", "field": "title", "text": "third"})
	for _, got := range []Object{snapshot(), feed()} {
		if number(got["blockedCount"]) != 3 || canonical(got["items"]) != "[]" {
			t.Fatalf("expected filtered empty response %s", raw(got))
		}
	}
	setNewsRules(t, s)
	for _, content := range []Object{snapshot(), feed()} {
		if len(array(content["items"])) != 3 || content["blockedCount"] != nil {
			t.Fatal("raw data lost", content)
		}
	}
}

func TestNewsBlockRankingLoaderAndCache(t *testing.T) {
	ctx := t.Context()
	s := builtinRSSTestServer(t)
	s.catalog = testCatalog(t)
	s.engine = testSourceEngine(t, s.catalog)
	dir := filepath.Join(s.catalog.config.Sources, "example")
	if err := writePrivateBytes(filepath.Join(dir, "load.js"), []byte(`
		export function load() {
			return {items: ["A","B","C","D","E"].map(title => ({title, url: "https://example.test/"+title}))}
		}`)); err != nil {
		t.Fatal(err)
	}
	if err := writePrivate(filepath.Join(dir, "source.json"), Object{"title": "Example", "color": "blue", "feeds": []any{Object{
		"id": "top", "metadata": Object{"type": "ranking"}, "network": []any{}, "loader": Object{"type": "custom", "load": "./load.js#load"},
	}}}); err != nil {
		t.Fatal(err)
	}
	if err := s.catalog.Refresh(ctx); err != nil {
		t.Fatal(err)
	}
	const feedID = "example:top"
	setNewsRules(t, s, Object{"scope": "all", "field": "title", "text": "^(B|D)$", "regex": true})
	check := func(content Object, want string) {
		t.Helper()
		var got string
		for _, row := range array(content["items"]) {
			item := object(row)
			if object(item["value"])["position"] != nil || content["kind"] != "ranking" {
				t.Fatalf("invalid ranking envelope: %s", raw(content))
			}
			got += fmt.Sprintf("%s%.0f", feedText(object(item["value"])["title"]), number(item["position"]))
		}
		if got != want {
			t.Fatalf("got %s, want %s: %s", got, want, raw(content))
		}
	}
	call := func(name string, input Object) Object {
		t.Helper()
		v, err := s.Action(ctx, name, input)
		if err != nil {
			t.Fatal(name, err)
		}
		return jsonValue(v)
	}
	feed := func() Object { return object(call("feed.load", Object{"feedId": feedID})["result"]) }
	check(feed(), "A1C3E5")
	cached, err := s.loadFeed(ctx, feedID, Object{}, "", nil)
	if err != nil || !cached.FetchProtected {
		t.Fatal("missing shared Feed cache", err)
	}
	unfiltered, err := cached.collection(true)
	if err != nil {
		t.Fatal(err)
	}
	check(jsonValue(unfiltered), "A1B2C3D4E5")
	created := call("liveCard.create", Object{"boardId": s.workspace.Read().Data.BoardOrder[0], "feedId": feedID, "patch": Object{}})
	request := Object{"cardId": created["cardId"]}
	check(object(call("liveCard.load", request)["content"]), "A1C3E5")
	check(object(call("liveCard.readSnapshot", request)["content"]), "A1C3E5")
	setNewsRules(t, s)
	check(object(call("liveCard.readSnapshot", request)["content"]), "A1B2C3D4E5")
	check(feed(), "A1B2C3D4E5")
}

func TestNewsBlockHistorySearchDiffAndExport(t *testing.T) {
	s := builtinRSSTestServer(t)
	s.ready = make(chan struct{})
	close(s.ready)
	ctx := t.Context()
	if _, err := s.workspace.Mutate(ctx, func(state *State) (any, error) { state.Data = validationWorkspace(2, 0); return nil, nil }); err != nil {
		t.Fatal(err)
	}
	for _, at := range []int64{1, 2} {
		load := Load{Params: Object{}, FetchedAt: at, LoadedAt: at, Result: FeedResult{Feed: Object{"id": "test:feed", "version": 1}}}
		for i := 0; i < 15; i++ {
			title := fmt.Sprintf("Sale %d %d", i, at)
			if i >= 12 {
				title = fmt.Sprintf("Visible %d", i)
			}
			load.Result.Items = append(load.Result.Items, raw(Object{"url": fmt.Sprintf("https://example.test/%02d", i), "title": []any{title}, "publishedAt": 100 - i}))
		}
		if _, err := s.database.Retain("history", load); err != nil {
			t.Fatal(err)
		}
	}
	var dataset string
	if err := s.database.history.QueryRow("SELECT id FROM history_datasets").Scan(&dataset); err != nil {
		t.Fatal(err)
	}
	query := func(input Object) Object {
		t.Helper()
		input["datasetId"] = dataset
		v, err := s.Call(ctx, "history.query", input)
		if err != nil {
			t.Fatal(err)
		}
		return object(v)
	}
	get := func() []any {
		return array(object(query(Object{"type": "get", "observedAt": 1})["observation"])["items"])
	}
	cardRule := Object{"scope": "liveCard", "target": "card-0", "field": "title", "text": "Sale"}
	setNewsRules(t, s, cardRule)
	if len(get()) != 15 {
		t.Fatal("a card-specific rule removed items from a shared dataset")
	}
	search := func(q Object) Object {
		t.Helper()
		page, err := s.Call(ctx, "history.search", q)
		if err != nil {
			t.Fatal(err)
		}
		return object(page)
	}
	for _, dedup := range []string{"identity", "url", "title"} {
		page := search(Object{"keyword": "Sale", "deduplicateBy": dedup, "limit": 2})
		if len(array(page["items"])) != 2 || object(array(page["items"])[0])["cardId"] != "card-1" {
			t.Fatal("blocked owner displaced an allowed duplicate", page)
		}
	}
	setNewsRules(t, s, Object{"scope": "source", "target": "test", "field": "title", "text": `^sale \d+`, "regex": true})
	page := search(Object{"limit": 2})
	if len(array(page["items"])) != 2 || page["hasMore"] != true || strings.Contains(string(raw(page)), "Sale") {
		t.Fatal(page)
	}
	tail := search(Object{"limit": 2, "cursor": page["nextCursor"]})
	if len(array(tail["items"])) != 1 || tail["hasMore"] != false || strings.Contains(string(raw(tail)), "Sale") {
		t.Fatal(tail)
	}
	if items := get(); len(items) != 3 || object(items[0])["position"] != 13 {
		t.Fatalf("history lost original positions: %s", raw(items))
	}
	observations := array(query(Object{"type": "observations"})["observations"])
	if len(observations) != 2 || object(observations[0])["itemCount"] != 3 {
		t.Fatal(observations)
	}
	if diff := query(Object{"type": "compare", "before": 1, "after": 2}); strings.Contains(string(raw(diff)), "Sale") {
		t.Fatal(diff)
	}
	count := 0
	err := s.SDK(ctx, Object{"version": 1, "method": "history.export", "datasetId": dataset}, func(v any) error {
		if len(array(object(v)["items"])) != 3 {
			return fmt.Errorf("unexpected export %s", raw(v))
		}
		count++
		return nil
	})
	if err != nil || count != 2 {
		t.Fatal(err, count)
	}
	setNewsRules(t, s)
	if len(get()) != 15 {
		t.Fatal("raw history was modified")
	}
}

func TestNewsBlockWidgetProjections(t *testing.T) {
	s := builtinRSSTestServer(t)
	data := validationWorkspace(2, 0)
	data.LiveCards["card-0"].Patch["metadata"] = Object{"title": []any{"Tech"}}
	rules := testNewsRules(t, Object{"scope": "liveCard", "target": "card-0", "text": "sale", "field": "title"}, Object{"scope": "feed", "target": "other:news", "text": "sale", "field": "title"}, Object{"scope": "all", "text": "global", "field": "title"}, Object{"scope": "source", "target": "examples", "field": "title", "text": "sale"})
	out, err := s.newsOutput(t.Context(), rules, data)
	if err != nil {
		t.Fatal(err)
	}
	sale := Object{"url": "https://example.org", "title": []any{"SALE"}}
	global := Object{"url": "https://example.net", "title": []any{"Global"}}
	rows := []any{Object{"cardId": "card-0", "value": sale}, Object{"cardId": "card-1", "value": sale}, Object{"feedId": "other:news", "value": sale}, sale, global}
	values := Object{"top": Object{"items": rows}, "extra": []any{global, sale}, "labels": []any{"Global", nil}}
	scoped := out.widget(Object{"preset": "live-card"}, Object{"feedId": "other:news", "items": []any{sale, Object{"title": []any{"Keep"}}}}, nil, 1)
	if number(scoped["blockedCount"]) != 1 {
		t.Fatal("missing parent feed scope", scoped)
	}
	if v := out.project([]any{Object{"identity": Object{"sourceId": "examples"}, "value": sale}}); len(array(v)) != 0 {
		t.Fatal("missing source scope", v)
	}
	original := canonical(values)
	for _, view := range []Object{{"preset": "live-card", "query": "top"}, {"entry": "view.js"}} {
		result := out.widget(view, values, nil, 1)
		value := object(result["data"])
		if len(array(object(value["top"])["items"])) != 2 || len(array(value["extra"])) != 1 || len(array(value["labels"])) != 2 || canonical(values) != original {
			t.Fatalf("mixed widget output: %s", raw(result))
		}
		if view["preset"] != nil && number(result["blockedCount"]) != 3 {
			t.Fatal(result)
		}
	}
}

func TestNewsBlockWidgetNestedItems(t *testing.T) {
	s := builtinRSSTestServer(t)
	rules := testNewsRules(t, Object{"scope": "feed", "target": "rss:news", "text": "sale", "field": "title"})
	out, err := s.newsOutput(t.Context(), rules, validationWorkspace(0, 0))
	if err != nil {
		t.Fatal(err)
	}
	blocked := Object{"feedId": "rss:news", "value": Object{"url": "https://example.org/a", "title": []any{"Sale"}}}
	kept := Object{"value": Object{"url": "https://example.org/b", "title": []any{"Public"}}}
	rows := []any{blocked, kept, blocked}
	data := Object{"news": Object{"items": rows}, "citations": []any{Object{"id": 1, "preview": blocked}, Object{"id": 2, "preview": kept}}}
	result := out.widget(Object{"entry": "view.js"}, data, nil, 1)
	value := object(result["data"])
	if canonical(object(value["news"])["items"]) != canonical([]any{kept}) ||
		canonical(value["citations"]) != canonical([]any{Object{"id": 1, "preview": nil}, Object{"id": 2, "preview": kept}}) ||
		result["blockedCount"] != nil || object(array(data["citations"])[0])["preview"] == nil {
		t.Fatalf("Incorrect preview projection: %s", raw(result))
	}
	live := out.widget(Object{"preset": "live-card", "query": "news"}, data, nil, 1)
	if number(live["blockedCount"]) != 2 || canonical(object(object(live["data"])["news"])["items"]) != canonical([]any{kept}) {
		t.Fatalf("Incorrect LiveCard projection: %s", raw(live))
	}
}

func TestNewsBlockWidgetCache(t *testing.T) {
	manifest := dataWidget(Object{"visible": Object{}})
	manifest["view"] = Object{"preset": "live-card", "query": "feed", "type": "ranking"}
	s, dir := widgetTestServer(t, manifest)
	s.workspace = workspaceTestServer(t).workspace
	if err := writePrivate(filepath.Join(dir, "data.json"), Object{"items": []any{
		Object{"title": "Sale", "url": "https://example.test/1"},
		Object{"url": "https://example.test/2", "title": []any{"Public"}},
	}}); err != nil {
		t.Fatal(err)
	}
	check := func(snapshot bool, count int) {
		t.Helper()
		v, err := s.widgets.execute(t.Context(), widgetDataRequest{widgetID: "example", trigger: "visible", snapshot: snapshot})
		items := array(object(object(object(v)["data"])["feed"])["items"])
		if err != nil || len(items) != count || number(object(items[count-1])["position"]) != 2 {
			t.Fatal(v, err)
		}
	}
	check(false, 2)
	setNewsRules(t, s, Object{"scope": "all", "field": "title", "text": "sale"})
	check(true, 1)
	check(false, 1)
	check(false, 1)
	setNewsRules(t, s)
	check(true, 2)
	check(false, 2)
}

func TestNewsBlockPluginAndSDKCache(t *testing.T) {
	t.Setenv("NEWSNEXT_PLUGINS_PATH", t.TempDir())
	s := browserTestApp(t)
	ctx := t.Context()
	if err := writePrivateBytes(filepath.Join(s.Config.Plugins, "sample", "index.js"), []byte(`
	export default {setup(ctx){ctx.registerActions({list:()=>[
		{url:"https://example.test/1", title:["Sale"]},
		{url:"https://example.test/2", title:["Public"]}
	]})}}`)); err != nil {
		t.Fatal(err)
	}
	if err := s.refreshPlugins(ctx); err != nil {
		t.Fatal(err)
	}
	call := func(method string, input Object) any {
		t.Helper()
		v, err := s.Call(ctx, method, input)
		if err != nil {
			t.Fatal(method, err)
		}
		return v
	}
	action := func() any { return call("actions.execute", Object{"name": "sample.list", "input": Object{}}) }
	call("cache.putMany", Object{"namespace": "test", "entries": []any{Object{"key": "news", "value": action()}}})
	cached := func() any {
		v := jsonValue(call("cache.getMany", Object{"namespace": "test", "keys": []any{"news"}}))
		return object(object(v["entries"])["news"])["value"]
	}
	setNewsRules(t, s, Object{"scope": "all", "field": "title", "text": "sale"})
	for _, v := range []any{action(), cached()} {
		if len(array(v)) != 1 || strings.Contains(canonical(v), "Sale") {
			t.Fatal(v)
		}
	}
	out := call("javascript.eval", Object{"script": "return (await client.actions.sample.list()).map(item=>item.title[0]).join(',')"})
	if strings.TrimSpace(text(object(out)["stdout"])) != `"Public"` {
		t.Fatal(out)
	}
	setNewsRules(t, s)
	if len(array(cached())) != 2 {
		t.Fatal("cache was modified")
	}
}

func BenchmarkNewsBlockCard(b *testing.B) {
	items := make([]json.RawMessage, 50)
	for i := range items {
		title := fmt.Sprintf("今日科技新闻 %d", i)
		if i%10 == 0 {
			title += " Sale"
		}
		items[i] = raw(Object{
			"title": []any{title}, "url": fmt.Sprintf("https://example.test/%d", i),
			"content": Object{"text": strings.Repeat("今日新闻摘要。", 10)}, "info": Object{"author": Object{"name": "Ada"}},
		})
	}
	for _, variant := range []string{"disabled", "title", "all", "regex-title", "regex-all"} {
		field, regex := strings.CutPrefix(variant, "regex-")
		b.Run(variant, func(b *testing.B) {
			var rawRules []any
			if field != "disabled" {
				for i := range 20 {
					word := fmt.Sprintf("word-%d", i)
					if i == 0 {
						word = "sale"
					}
					if regex {
						word += `\b`
					}
					rawRules = append(rawRules, Object{"scope": "all", "field": field, "text": word, "regex": regex})
				}
			}
			rules := testNewsRules(b, rawRules...)
			b.ReportAllocs()
			for b.Loop() {
				page, _ := (Load{Result: FeedResult{Metadata: Object{"type": "ranking"}, Items: items}}).collection(true)
				rules.filter("test:news", "card-0", "Tech").project(page)
			}
		})
	}
}

func TestRankingHistoryKeepsSamplesAndFirstVisibleOccurrence(t *testing.T) {
	s := builtinRSSTestServer(t)
	ctx := t.Context()
	if _, err := s.workspace.Mutate(ctx, func(state *State) (any, error) {
		state.Data = validationWorkspace(2, 0)
		return nil, nil
	}); err != nil {
		t.Fatal(err)
	}
	const url = "https://example.test/topic"
	news := func(title string) json.RawMessage {
		return raw(Object{"id": "topic", "title": []any{title}, "url": url})
	}
	missing := raw(Object{"title": []any{"Other"}, "url": "https://example.test/other"})
	start := now() - 10000
	for i, items := range [][]json.RawMessage{
		{news("Sale 1"), missing, news("Public")}, {missing}, {news("Sale 2")}, {missing, news("Public")},
	} {
		load := Load{Params: Object{}, FetchedAt: start + int64(i), Result: FeedResult{
			Feed: Object{"id": "test:feed", "version": 1}, Metadata: Object{"type": "ranking"}, Items: items,
		}}
		if _, err := s.database.Retain("history", load); err != nil {
			t.Fatal(err)
		}
	}
	check := func(card, id, want string) {
		t.Helper()
		rows, err := s.ranking(ctx, Object{"cardId": card, "id": id, "url": url, "feedVersion": 1, "params": Object{}})
		if err != nil {
			t.Fatal(err)
		}
		positions := []any{}
		for i, row := range array(rows) {
			if object(row)["observedAt"] != start+int64(i) {
				t.Fatalf("broken timeline: %s", raw(rows))
			}
			positions = append(positions, object(row)["position"])
		}
		if canonical(positions) != want {
			t.Fatalf("positions %s, want %s", raw(positions), want)
		}
	}
	check("card-0", "topic", "[1,null,1,2]")
	setNewsRules(t, s, Object{"scope": "liveCard", "target": "card-0", "field": "title", "regex": true, "text": "^sale [0-9]$"})
	check("card-0", "topic", "[3,null,null,2]")
	check("card-0", "", "[3,null,null,2]")
	check("card-1", "topic", "[1,null,1,2]")
	setNewsRules(t, s)
	check("card-0", "topic", "[1,null,1,2]")
}
