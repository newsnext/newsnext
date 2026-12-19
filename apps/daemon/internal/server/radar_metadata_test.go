package server

import (
	"strings"
	"testing"
)

func TestRadarPageQueryKey(t *testing.T) {
	// The extension uses JSON.stringify on the tuple, including traversal keys
	// in the order received over the wire and unescaped Unicode line separators.
	query := Object{
		"select": []any{"h1 > a", "[data-title]"}, "scope": "document",
		"traverse": []any{Object{"type": "parent"}, Object{"type": "next", "selector": "img"}},
		"attr":     "data-title", "content": "text", "brSeparator": "\n", "all": true, "separator": "&\u2028",
	}
	want := `[["h1 > a","[data-title]"],"document",[{"type":"parent"},{"selector":"img","type":"next"}],"data-title","text","\n",true,"&` + "\u2028" + `"]`
	if key := radarPageQueryKey(query); key != want {
		t.Fatalf("Unexpected query key %q", key)
	}
	if key := radarPageQueryKey(Object{}); key != `["","","","","","",false,""]` {
		t.Fatalf("Unexpected empty query key %q", key)
	}
}

func TestRadarMetadataSelectionAndTemplates(t *testing.T) {
	params := Object{"sort": Object{"type": "select", "values": []any{Object{"value": "latest", "label": "Latest"}}}}
	scope := Object{
		"feed":  feedTemplateParams(params, Object{"sort": "latest"}),
		"radar": Object{"page": Object{"title": "News"}, "path": Object{"user": "alice"}, "query": Object{"id": "42"}},
	}
	metadata := Object{
		"title":       []any{Object{"name": Object{"select": "h1", "transform": "normalize_whitespace"}, "url": "/{{ radar.path.user }}"}, "{{ feed.paramLabels.sort }}"},
		"description": Object{"select": ".bio", "template": "{{ field.value }} · {{ feed.params.sort }} · {{ request.url }}"},
		"icon":        Object{"select": "img", "attr": "src", "transform": "absolute_url"},
		"info": Object{
			"author":  Object{"name": "{{ radar.path.user }}", "id": "{{ radar.query.id }}", "icon": "/avatar"},
			"channel": Object{"value": "{{ radar.page.title }}", "hidden": true},
		},
	}
	m, err := compileRadarMetadata(metadata, params, "test:feed.radar.0.patch.metadata")
	if err != nil {
		t.Fatal(err)
	}
	if len(m.queries) != 3 {
		t.Fatalf("Unexpected page queries %v", m.queries)
	}
	for _, read := range m.queries {
		if read.query["transform"] != nil || read.query["template"] != nil {
			t.Fatalf("Browser received a server-side field operation %v", read.query)
		}
		if read.key != radarPageQueryKey(read.query) {
			t.Fatalf("Unexpected selection key %q for %v", read.key, read.query)
		}
	}
	selections := Object{
		`["h1","","","","","",false,""]`:     " Alice   Chen ",
		`[".bio","","","","","",false,""]`:   "Dev",
		`["img","","","src","","",false,""]`: "/photo",
	}
	got, err := m.render(t.Context(), scope, selections, "https://page.test/profile", "https://source.test/")
	if err != nil {
		t.Fatal(err)
	}
	want := Object{
		"title":       []any{Object{"name": "Alice Chen", "url": "https://source.test/alice"}, "Latest"},
		"description": "Dev · latest · https://page.test/profile",
		"icon":        "https://page.test/photo",
		"info": Object{
			"author":  Object{"name": "alice", "id": "42", "icon": "https://source.test/avatar"},
			"channel": Object{"value": "News", "hidden": true},
		},
	}
	if canonical(got) != canonical(want) {
		t.Fatalf("Got %s, want %s", raw(got), raw(want))
	}
}

func TestRadarMetadataMissingSelections(t *testing.T) {
	m, err := compileRadarMetadata(Object{
		"title": []any{Object{"id": "author", "name": Object{"select": "h1"}}, "Latest"},
		"info":  Object{"author": Object{"url": "/ignored", "name": Object{"select": "h1"}}},
	}, Object{}, "metadata")
	if err != nil {
		t.Fatal(err)
	}
	values, err := m.render(t.Context(), Object{}, Object{m.queries[0].key: "\t "}, "https://page.test/", "")
	if err != nil || len(values) != 0 {
		t.Fatalf("Missing labels must preserve Feed defaults, got %v, %v", values, err)
	}
}

func TestRadarMetadataValidation(t *testing.T) {
	for _, tc := range []struct {
		metadata Object
		path     string
	}{
		{Object{"type": "timeline"}, "metadata.type"},
		{Object{"title": "{{ feed.params.missing }}"}, "metadata.title"},
		{Object{"description": Object{"select": []any{}}}, "metadata.description.select"},
		{Object{"icon": Object{"attr": "invalid attribute"}}, "metadata.icon.attr"},
		{Object{"icon": Object{"traverse": Object{"type": "next", "selector": strings.Repeat("🥝", 251)}}}, "metadata.icon.traverse"},
		{Object{"info": Object{"user": Object{"name": Object{"template": "{{ radar.page.title }}"}}}}, "metadata.info.user.name.template"},
		{Object{"title": []any{Object{"transform": Object{"op": "regex_extract", "pattern": "["}}}}, "metadata.title.0.transform"},
	} {
		if _, err := compileRadarMetadata(tc.metadata, Object{}, "metadata"); err == nil || !strings.Contains(err.Error(), tc.path) {
			t.Errorf("Missing error for %s: %v", tc.path, err)
		}
	}
}
