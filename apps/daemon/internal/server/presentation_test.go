package server

import (
	"fmt"
	"path/filepath"
	"testing"

	"github.com/MoeForge/moego/json"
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
			if _, _, err := database.retainContext(ctx, "scope", saved, &cardProjection{id: "card", value: raw(cardSnapshot{Load: saved})}); err != nil {
				t.Fatal(err)
			}
			card := Card{FeedID: "example:feed", HistoryScopeID: "scope", Patch: Object{"params": Object{"owner": test.owner}}}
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
			if (read["content"] != nil) != test.want {
				t.Fatalf("Unexpected retained snapshot: %s", raw(read))
			}
			summaries, err := service.cardSummaries(ctx, []string{"card"})
			if err != nil {
				t.Fatal(err)
			}
			summary := object(array(summaries)[0])
			for _, field := range []string{"inputKey", "definitionStatus", "feed", "metadata"} {
				if canonical(read[field]) != canonical(summary[field]) {
					t.Fatalf("Summary and full view disagree on %s: %s / %s", field, raw(read), raw(summary))
				}
			}
			if number(summary["revision"]) <= number(read["revision"]) {
				t.Fatal("Card view revisions must increase")
			}
			if _, hasItems := summary["content"]; hasItems {
				t.Fatal("Summary returned content")
			}
			if _, hasParams := object(summary["feed"])["params"]; hasParams {
				t.Fatal("Card presentation leaked its parameter schema")
			}
			if test.want && canonical(object(summary["metadata"])["title"]) != canonical([]any{"Saved"}) {
				t.Fatalf("Retained snapshot lost its metadata: %s", raw(summary))
			}
		})
	}
}

func TestCardCommitsKeepNewestContentAndRejectChangedInputs(t *testing.T) {
	for _, readonly := range []bool{false, true} {
		t.Run(fmt.Sprint("readonly=", readonly), func(t *testing.T) { testCardCommits(t, readonly) })
	}
}

func testCardCommits(t *testing.T, readonly bool) {
	ctx := t.Context()
	database, err := openDatabase(filepath.Join(t.TempDir(), "history.db"), false, true)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { database.Close() })
	feed := Object{"id": "example:feed", "version": 1, "source": Object{"title": "Example", "color": "blue"}, "metadata": Object{}}
	card := Card{FeedID: "example:feed", HistoryScopeID: "test", Patch: Object{}}
	service := &Server{database: database, catalog: &catalog{feeds: map[string]Object{card.FeedID: feed}, sources: map[string]*Source{}}, workspace: &Workspace{state: workspaceFile{State: State{Data: ApplicationData{LiveCards: map[string]Card{"card": card}}}}}}
	service.Config.Readonly = readonly
	execution := &feedExecution{feed: feed}
	newer := Load{Params: Object{}, LoadedAt: 300, FetchedAt: 300, Result: FeedResult{Feed: feed, Metadata: Object{"title": []any{"Newest"}}, Items: []json.RawMessage{}}}
	_, first, err := service.commitCardLoad(ctx, "card", card, execution, nil, newer)
	if err != nil {
		t.Fatal(err)
	}
	older := newer
	older.LoadedAt, older.FetchedAt = 100, 100
	older.Result.Metadata = Object{"title": []any{"Old"}}
	_, late, err := service.commitCardLoad(ctx, "card", card, execution, nil, older)
	if err != nil {
		t.Fatal(err)
	}
	if number(late["revision"]) <= number(first["revision"]) || feedText(object(late["metadata"])["title"]) != "Newest" || number(object(late["content"])["fetchedAt"]) != 300 {
		t.Fatalf("Late commit regressed the card view: %s", raw(late))
	}
	read, err := service.readCard(ctx, "card")
	if err != nil || feedText(object(read["metadata"])["title"]) != "Newest" || number(object(read["content"])["fetchedAt"]) != 300 {
		t.Fatalf("Late commit regressed persisted content: %v, %s", err, raw(read))
	}
	summaries, err := service.cardSummaries(ctx, []string{"card"})
	if err != nil || feedText(object(object(array(summaries)[0])["metadata"])["title"]) != "Newest" {
		t.Fatalf("Summary regressed after a successful card load: %v, %s", err, raw(summaries))
	}
	changed := card
	changed.Metadata = Object{"title": []any{"Changed"}}
	service.workspace.state.Data.LiveCards["card"] = changed
	if _, _, err := service.commitCardLoad(ctx, "card", card, execution, nil, newer); err == nil {
		t.Fatal("A result for old creation metadata was accepted")
	}
}

func TestCardDefaultsSurviveSharedFeedRefresh(t *testing.T) {
	feed := Object{"metadata": Object{"title": []any{"Column"}, "description": "About"}}
	card := Card{Metadata: Object{"title": []any{"Real name"}, "description": "Page description"}}
	for _, test := range []struct {
		loaded Object
		want   string
	}{
		{Object{}, "Real name"},
		{Object{"title": []any{"Renamed"}}, "Renamed"},
		{Object{"title": []any{"Column"}}, "Column"},
	} {
		result, err := resolveFeedResult(t.Context(), feed, "example:column", nil, FeedResult{Metadata: test.loaded})
		if err != nil {
			t.Fatal(err)
		}
		got, err := resolveCardMetadata(t.Context(), card, feed, &result)
		if err != nil || feedText(got["title"]) != test.want || got["description"] != "Page description" {
			t.Fatalf("unexpected card defaults: %v %v", got, err)
		}
	}
}
