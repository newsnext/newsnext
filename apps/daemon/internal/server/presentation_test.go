package server

import (
	"encoding/json"
	"path/filepath"
	"testing"
)

func TestExpiredCardSnapshotsRemainReadable(t *testing.T) {
	for _, test := range []struct {
		name    string
		version int
		owner   string
		pending bool
		want    bool
	}{
		{name: "available", version: 1, owner: "alice", want: true},
		{name: "missing", owner: "alice", want: true},
		{name: "unresolved", owner: "alice", pending: true, want: true},
		{name: "changed-version", version: 2, owner: "alice"},
		{name: "changed-params", version: 1, owner: "bob"},
	} {
		t.Run(test.name, func(t *testing.T) {
			ctx := t.Context()
			database, err := openDatabase(filepath.Join(t.TempDir(), "history.db"), false, true)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { database.Close() })
			feed := Object{
				"id": "example:feed", "version": 1,
				"source":   Object{"title": "Example", "color": "blue"},
				"params":   Object{"owner": Object{"type": "text", "title": "Owner", "default": "alice"}},
				"metadata": Object{"title": []any{"Default"}},
			}
			saved := Load{
				Params: Object{"owner": "alice"}, FetchedAt: 100, LoadedAt: 100,
				Result: FeedResult{Feed: feed, Metadata: Object{"title": []any{"Saved"}}, Items: []json.RawMessage{raw(Object{"title": []any{"Saved item"}, "url": "https://example.com/item"})}},
			}
			if err := database.PutCache(ctx, "app-card", map[string]json.RawMessage{"card": raw(saved)}, 1, 1); err != nil {
				t.Fatal(err)
			}
			card := Card{FeedID: "example:feed", Patch: Object{"params": Object{"owner": test.owner}}}
			catalog := &catalog{feeds: map[string]Object{}, sources: map[string]*Source{}}
			if test.version > 0 {
				definition := clone(feed)
				definition["version"] = test.version
				catalog.feeds[card.FeedID] = definition
			} else if test.pending {
				catalog.sources["example"] = &Source{ID: "example"}
			}
			service := &Server{
				database: database, catalog: catalog,
				workspace: &Workspace{state: workspaceFile{State: State{Data: ApplicationData{LiveCards: map[string]Card{"card": card}}}}},
			}
			read, err := service.readCard(ctx, "card")
			if err != nil {
				t.Fatal(err)
			}
			if (read["snapshot"] != nil) != test.want {
				t.Fatalf("Unexpected retained snapshot: %s", raw(read))
			}
			summaries, err := service.cardSummaries(ctx, []string{"card"})
			if err != nil {
				t.Fatal(err)
			}
			summary := object(array(summaries)[0])
			if (summary["loadedAt"] != nil) != test.want {
				t.Fatalf("Summary disagrees with its retained snapshot: %s", raw(summary))
			}
			if test.want && canonical(object(summary["metadata"])["title"]) != canonical([]any{"Saved"}) {
				t.Fatalf("Retained snapshot lost its metadata: %s", raw(summary))
			}
		})
	}
}
