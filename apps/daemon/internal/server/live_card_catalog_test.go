package server

import (
	"context"
	"reflect"
	"testing"
)

func TestLiveCardCatalogResolvesDefaultMetadata(t *testing.T) {
	feed := Object{"id": "example:list", "params": Object{"scope": Object{"type": "select", "default": "all", "values": []any{Object{"value": "all", "label": "All"}}}}, "metadata": Object{"title": []any{"Items", "{{ feed.paramLabels.scope }}"}}}
	app := &Server{catalog: &catalog{sources: map[string]*Source{}, feeds: map[string]Object{"example:list": feed}}}
	entries, err := app.liveCardCatalog(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 2 || entries[1]["id"] != rssFeedID || !reflect.DeepEqual(object(entries[0]["metadata"])["title"], []any{"Items", "All"}) {
		t.Fatalf("unexpected LiveCard catalog: %s", raw(entries))
	}
	if !reflect.DeepEqual(object(feed["metadata"])["title"], []any{"Items", "{{ feed.paramLabels.scope }}"}) {
		t.Fatal("catalog display mutated the authored definition")
	}
}
