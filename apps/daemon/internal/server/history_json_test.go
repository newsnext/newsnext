package server

import (
	"context"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/MoeForge/moego/json"
)

func TestRawFieldsPreserveOrderAndRawValues(t *testing.T) {
	input := json.RawMessage(` { "z": 9007199254740993, "a\u002eb": {"n":1e+20}, "文本":"新闻🌍", "z": null } `)
	fields, err := rawFields(input)
	want := []rawField{
		{name: "z", value: json.RawMessage(`9007199254740993`)},
		{name: "a.b", value: json.RawMessage(`{"n":1e+20}`)},
		{name: "文本", value: json.RawMessage(`"新闻🌍"`)},
		{name: "z", value: json.RawMessage(`null`)},
	}
	if err != nil || !reflect.DeepEqual(fields, want) {
		t.Fatalf("fields = %#v, error = %v", fields, err)
	}
	fields, err = rawFields(json.RawMessage(`{}`))
	if err != nil || fields == nil || len(fields) != 0 {
		t.Fatalf("empty object fields = %#v, error = %v", fields, err)
	}
	for _, input := range []string{``, `null`, `[]`, `42`, `{"a":1} trailing`, `{"a":1} {}`, `{"a":1,}`, `{"a":"\q"}`} {
		if _, err := rawFields(json.RawMessage(input)); err == nil {
			t.Errorf("accepted invalid object %q", input)
		}
	}
}

func TestHistoryComparisonReportsChangedFieldsAndInformationOrder(t *testing.T) {
	db, err := openDatabase(filepath.Join(t.TempDir(), "history.db"), false, true)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	items := []json.RawMessage{
		json.RawMessage(`{"url":"https://example.test/","title":"Before","removed":null,"info":{"z":1,"a":2},"stats":{"a":1,"b":2}}`),
		json.RawMessage(`{"url":"https://example.test/","title":"After","added":null,"info":{"a":2,"z":1},"stats":{"b":2,"a":1}}`),
	}
	for index, item := range items {
		load := Load{Params: Object{}, FetchedAt: int64(index + 1), Result: FeedResult{
			Feed:  Object{"id": "test:feed", "version": 1, "metadata": Object{"type": "ranking"}},
			Items: []json.RawMessage{item},
		}}
		if _, err := db.Retain("scope", load); err != nil {
			t.Fatal(err)
		}
	}
	var datasetID string
	if err := db.history.QueryRow("SELECT id FROM history_datasets").Scan(&datasetID); err != nil {
		t.Fatal(err)
	}
	result, err := db.compare(context.Background(), datasetID, 1, 2)
	if err != nil {
		t.Fatal(err)
	}
	diff := object(result["diff"])
	updated := array(diff["updated"])
	if len(updated) != 1 {
		t.Fatalf("unexpected diff: %s", raw(diff))
	}
	changed := object(updated[0])["changedFields"]
	if !reflect.DeepEqual(changed, []string{"added", "info", "removed", "title"}) {
		t.Fatalf("changed fields = %v", changed)
	}
	for _, key := range []string{"added", "missing", "moved"} {
		if len(array(diff[key])) != 0 {
			t.Fatalf("unexpected %s: %s", key, raw(diff[key]))
		}
	}
}

func TestContentValuePreservesInformationOrder(t *testing.T) {
	input := json.RawMessage(`{"url":"https://example.test/","title":"新闻","info":{"z":9007199254740993,"a":1e+20},"stats":{"score":42},"extra":[true,null,"\u4e2d"]}`)
	content, order, err := contentValue(input, Object{"title": nil, "info": nil, "extra": nil})
	want := `{"title":"新闻","info":{"z":9007199254740993,"a":1e+20},"extra":[true,null,"\u4e2d"]}`
	if err != nil || string(content) != want || !reflect.DeepEqual(order, []string{"z", "a"}) {
		t.Fatalf("content = %s, order = %v, error = %v", content, order, err)
	}
}
