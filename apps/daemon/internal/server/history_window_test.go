package server

import (
	"fmt"
	"path/filepath"
	"testing"

	"github.com/MoeForge/moego/json"
)

func TestHistoryWindowKeepsObservationsSeparate(t *testing.T) {
	app := builtinRSSTestServer(t)
	data := validationWorkspace(2, 0)
	data.LiveCards["card-1"].Patch["params"] = Object{"channel": 1}
	if _, err := app.workspace.Mutate(t.Context(), func(state *State) (any, error) { state.Data = data; return nil, nil }); err != nil {
		t.Fatal(err)
	}
	setNewsRules(t, app, Object{"scope": "liveCard", "target": "card-0", "field": "title", "text": "Sale"})
	// Both streams reuse the same content. Only the second allows Sale.
	for _, params := range []Object{{}, {"channel": 1}} {
		for i, likes := range []int{3, 3, 7} {
			load := Load{Params: params, FetchedAt: int64(i + 1), Result: FeedResult{
				Feed:     Object{"id": "test:feed", "version": 1},
				Metadata: Object{"type": "ranking", "title": []any{fmt.Sprint(i + 1)}},
				Items:    []json.RawMessage{raw(Object{"title": []any{"Sale"}, "url": "https://news.test/item", "stats": Object{"likes": likes}})},
			}}
			if _, err := app.database.Retain("history", load); err != nil {
				t.Fatal(err)
			}
		}
	}
	result, err := app.dispatch(t.Context(), "history.collected", Object{"from": 1, "to": 3})
	rows := array(object(result)["observations"])
	if err != nil || len(rows) != 6 {
		t.Fatalf("observations %v: %v", rows, err)
	}
	for i, row := range rows {
		record := object(row)
		at := 3 - i/2
		if int(number(record["observedAt"])) != at || text(array(object(record["metadata"])["title"])[0]) != fmt.Sprint(at) {
			t.Fatal(record)
		}
		items := array(record["items"])
		if stringArray(record["cardIds"])[0] == "card-0" {
			if len(items) != 0 {
				t.Fatal("shared snapshot bypassed a card filter", row)
			}
			continue
		}
		want := 3
		if at == 3 {
			want = 7
		}
		if len(items) != 1 {
			t.Fatal(record)
		}
		value := object(object(items[0])["value"])
		if int(number(object(value["stats"])["likes"])) != want {
			t.Fatal(record)
		}
	}
}

func BenchmarkHistoryWindow(b *testing.B) {
	if err := initializeContracts(); err != nil {
		b.Fatal(err)
	}
	db, err := openDatabase(filepath.Join(b.TempDir(), "history.db"), false, true)
	if err != nil {
		b.Fatal(err)
	}
	b.Cleanup(func() { db.Close() })
	app := &Server{database: db, workspace: &Workspace{}}
	data := validationWorkspace(12, 0)
	app.workspace.state.Data = data
	for i := range 12 {
		params := Object{"channel": i}
		data.LiveCards[fmt.Sprintf("card-%d", i)].Patch["params"] = params
		for at := range 6 {
			var items []json.RawMessage
			for n := range 30 {
				id := (n + at/2) % 32
				items = append(items, raw(Object{
					"id": fmt.Sprint(id), "url": fmt.Sprintf("https://news.test/%d/%d", i, id),
					"title": []any{fmt.Sprintf("Topic %d in section %d", id, i)}, "stats": Object{"likes": id + at/2},
				}))
			}
			load := Load{Params: params, FetchedAt: int64(at + 1), Result: FeedResult{Feed: Object{"id": "test:feed", "version": 1}, Metadata: Object{"type": "ranking"}, Items: items}}
			if _, err := db.Retain("history", load); err != nil {
				b.Fatal(err)
			}
		}
	}
	for _, q := range []struct {
		method, key string
		limit       int
	}{{"history.collected", "observations", 1}, {"history.collected", "observations", 10}, {"history.collected", "observations", 50}, {"history.changes", "changes", 10}} {
		b.Run(fmt.Sprintf("%s/%d", q.method, q.limit), func(b *testing.B) {
			input := Object{"from": 1, "to": 6, "boardIds": data.BoardOrder, "limit": q.limit}
			ctx := b.Context()
			v, err := app.dispatch(ctx, q.method, input)
			if err != nil || len(array(object(v)[q.key])) != q.limit {
				b.Fatalf("unexpected window %v: %v", v, err)
			}
			b.ReportAllocs()
			for b.Loop() {
				if _, err := app.dispatch(ctx, q.method, input); err != nil {
					b.Fatal(err)
				}
			}
		})
	}
}

func BenchmarkListPayloads(b *testing.B) {
	const manifest = `{
        "title":"Test","color":"blue",
        "feeds":[{
            "id":"feed","name":"News","network":[{"host":"example.test","methods":["GET"]}],
            "metadata":{"title":"Trending","type":"ranking"},
            "params":{"count":{"title":"Count","type":"number","default":20}},
            "loader":{"type":"rss","url":"https://example.test/feed"}
        }]
    }`
	cat := testCatalog(b)
	for i := range 50 {
		path := filepath.Join(cat.config.Sources, fmt.Sprintf("sample-%d.json", i))
		if err := writePrivateBytes(path, []byte(manifest)); err != nil {
			b.Fatal(err)
		}
	}
	if err := cat.Refresh(b.Context()); err != nil {
		b.Fatal(err)
	}
	app := &Server{catalog: cat, workspace: &Workspace{}}
	app.workspace.state.Data = validationWorkspace(100, 15)
	for _, name := range []string{"board.list", "feed.list", "source.list"} {
		b.Run(name, func(b *testing.B) {
			ctx := b.Context()
			read := func() int {
				v, err := app.dispatch(ctx, name, Object{})
				if err != nil {
					b.Fatal(err)
				}
				return len(raw(v))
			}
			size := read()
			if size < 20 {
				b.Fatal("empty list", size)
			}
			for b.Loop() {
				read()
			}
			b.ReportMetric(float64(size), "bytes/result")
		})
	}
}
