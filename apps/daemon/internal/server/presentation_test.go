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
			if read.Refreshed || (read.Content != nil) != test.want {
				t.Fatalf("Unexpected retained snapshot: %s", raw(read))
			}
			if test.name == "missing" {
				loaded, err := service.loadCard(ctx, "card")
				if err != nil || loaded.Refreshed || loaded.DefinitionStatus != "missing" || canonical(loaded.Content) != canonical(read.Content) {
					t.Fatalf("Missing definition lost the saved result: %s %v", raw(loaded), err)
				}
			}
			summaries, err := service.cardSummaries(ctx, []string{"card"})
			if err != nil {
				t.Fatal(err)
			}
			summary := jsonValue(summaries[0])
			full := jsonValue(read)
			for _, field := range []string{"inputKey", "definitionStatus", "feed", "metadata"} {
				if canonical(full[field]) != canonical(summary[field]) {
					t.Fatalf("Summary and full view disagree on %s: %s / %s", field, raw(read), raw(summary))
				}
			}
			if summaries[0].Revision <= read.Revision {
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
	feed := Object{"id": "example:feed", "version": 1, "source": Object{"title": "Example", "color": "blue"}, "metadata": Object{},
		"params": Object{"topic": Object{"type": "text", "title": "Topic", "default": "all"}}}
	card := Card{FeedID: "example:feed", HistoryScopeID: "test", Patch: Object{"params": Object{"topic": " news "}}}
	service := &Server{database: database, catalog: &catalog{feeds: map[string]Object{card.FeedID: feed}, sources: map[string]*Source{}}, workspace: &Workspace{state: workspaceFile{State: State{Data: ApplicationData{LiveCards: map[string]Card{"card": card}}}}}}
	service.Config.Readonly = readonly
	execution := &feedExecution{feed: feed}
	newer := Load{Params: Object{"topic": "news"}, LoadedAt: 300, FetchedAt: 300, Result: FeedResult{Feed: feed, Metadata: Object{"title": []any{"Newest"}}, Items: []json.RawMessage{}}}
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
	if !first.Refreshed || late.Refreshed || late.Revision <= first.Revision || feedText(late.Metadata["title"]) != "Newest" || late.Content.FetchedAt != 300 {
		t.Fatalf("Late commit regressed the card view: %s", raw(late))
	}
	read, err := service.readCard(ctx, "card")
	if err != nil || read.Refreshed || feedText(read.Metadata["title"]) != "Newest" || read.Content.FetchedAt != 300 {
		t.Fatalf("Late commit regressed persisted content: %v, %s", err, raw(read))
	}
	summaries, err := service.cardSummaries(ctx, []string{"card"})
	if err != nil || feedText(summaries[0].Metadata["title"]) != "Newest" {
		t.Fatalf("Summary regressed after a successful card load: %v, %s", err, raw(summaries))
	}
	changed := card
	changed.Metadata = Object{"title": []any{"Changed"}}
	service.workspace.state.Data.LiveCards["card"] = changed
	if _, _, err := service.commitCardLoad(ctx, "card", card, execution, nil, newer); err == nil {
		t.Fatal("A result for old creation metadata was accepted")
	}
	changed.Patch = Object{"params": Object{"topic": " sports "}}
	service.workspace.state.Data.LiveCards["card"] = changed
	if read, err := service.readCard(ctx, "card"); err != nil || read == nil || read.Content != nil {
		t.Fatalf("A read reused a snapshot from different parameters: %v %v", read, err)
	}
	older.Params = Object{"topic": "sports"}
	_, updated, err := service.commitCardLoad(ctx, "card", changed, execution, nil, older)
	if err != nil || updated == nil || updated.Content == nil || updated.Content.Params["topic"] != "sports" || updated.Content.FetchedAt != 100 {
		t.Fatalf("A newer incompatible snapshot superseded this refresh: %v %v", updated, err)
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
		result, err := resolveFeedResult(t.Context(), feed, nil, FeedResult{Metadata: test.loaded})
		if err != nil {
			t.Fatal(err)
		}
		got, err := resolveCardMetadata(t.Context(), card, feed, &result)
		if err != nil || feedText(got["title"]) != test.want || got["description"] != "Page description" {
			t.Fatalf("unexpected card defaults: %v %v", got, err)
		}
	}
}
