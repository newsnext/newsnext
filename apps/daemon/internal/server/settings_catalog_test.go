package server

import (
	"context"
	"reflect"
	"testing"
)

func TestSettingsCatalogResolvesDefaultMetadata(t *testing.T) {
	feed := Object{"id": "example:list", "vars": Object{"labels": Object{"all": "All"}}, "params": Object{"scope": Object{"type": "select", "default": "all", "values": []any{Object{"value": "all", "label": "All"}}}}, "metadata": Object{"title": []any{"Items", "{{ source.vars.labels[scope.params.scope] }}"}}}
	app := &Server{catalog: &catalog{sources: map[string]*Source{}, feeds: map[string]Object{"example:list": feed}}}
	result, err := app.settingsCatalog(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	entries := result.([]Object)
	if len(entries) != 1 || !reflect.DeepEqual(object(entries[0]["metadata"])["title"], []any{"Items", "All"}) {
		t.Fatalf("unresolved catalog title: %s", raw(result))
	}
	if !reflect.DeepEqual(object(feed["metadata"])["title"], []any{"Items", "{{ source.vars.labels[scope.params.scope] }}"}) {
		t.Fatal("catalog display mutated the authored definition")
	}
}
