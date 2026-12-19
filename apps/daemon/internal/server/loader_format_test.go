package server

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"
)

func TestLoaderJSONProjection(t *testing.T) {
	loader := Object{
		"type": "json", "items": "data[?ad != `1`]", "sortByTimestamp": true,
		"fields": Object{
			"title": []any{Object{"name": "author", "url": "profile"}, "headline"},
			"id":    "id", "url": Object{"template": "/posts/{{ item.id }}"},
			"publishedAt": "time", "stats": Object{"likes": "likes", "views": "views"},
			"content": Object{"pictures": "pictures", "thumbnail": "cover"},
			"mark":    Object{"label": "label", "src": "mark"},
			"info": Object{
				"tracking": Object{"value": "promoted", "hidden": true, "text": "empty"},
				"owners": Object{"items": "people", "fields": Object{
					"name": "name",
					"url":  Object{"select": "id", "template": "/people/{{ item.id }}"},
					"id":   Object{"select": "id", "template": "user:{{ field.value }}"},
				}},
			},
		},
		"metadata": Object{
			"title": []any{Object{"select": "topic", "template": "{{ feed.paramLabels.topic }} {{ field.value }}"}},
			"url":   Object{"template": "{{ request.url }}"},
			"info":  Object{"group": Object{"items": "groups", "fields": Object{"name": Object{"template": "{{ item.value }}"}}}},
		},
	}
	params := Object{"topic": Object{"type": "select", "values": []any{Object{"label": "New", "value": "latest"}}}}
	parse, err := compileLoaderFormat(loader, "https://example.test", params, false)
	if err != nil {
		t.Fatal(err)
	}
	body := []byte(`{"topic":"Stories","groups":[{"value":"Main"}],"data":[
		{"id":1,"headline":"Undated","label":"a"},
		{"id":2,"time":2,"headline":"Ad","ad":1},
		{"id":0,"time":"0","author":"Ada","profile":"/ada","headline":"Post","likes":"12","views":"","promoted":false,"empty":"","mark":"/mark","label":"Hot","people":[{"name":"No ID"},{"name":"With ID","id":7}],"pictures":["/a","//cdn.test/b"],"cover":"/c"},
		{"id":3,"time":-1,"headline":"Old"},
		{"id":4,"time":-1,"headline":"Same time"},
		{"id":5}
	]}`)
	result, err := parse(t.Context(), body, "https://api.test/rows", Object{"topic": "latest"})
	if err != nil {
		t.Fatal(err)
	}
	normalized, err := normalizeFeedOutput(t.Context(), result)
	if err != nil {
		t.Fatal(err)
	}
	want := Object{
		"items": []any{
			Object{"id": "0", "title": []any{Object{"name": "Ada", "url": "https://example.test/ada"}, "Post"}, "url": "https://example.test/posts/0",
				"publishedAt": 0, "stats": Object{"likes": 12},
				"info":    Object{"tracking": Object{"value": false, "text": "", "hidden": true}, "owners": []any{Object{"name": "No ID"}, Object{"name": "With ID", "url": "https://example.test/people/7", "id": "user:7"}}},
				"content": Object{"pictures": []any{"https://example.test/a", "https://cdn.test/b"}, "thumbnail": "https://example.test/c"},
				"mark":    Object{"src": "https://example.test/mark", "label": "Hot"}},
			Object{"id": "3", "title": []any{"Old"}, "url": "https://example.test/posts/3", "publishedAt": -1},
			Object{"id": "4", "title": []any{"Same time"}, "url": "https://example.test/posts/4", "publishedAt": -1},
			Object{"id": "1", "title": []any{"Undated"}, "url": "https://example.test/posts/1"},
		},
		"metadata": Object{"title": []any{"New Stories"}, "url": "https://api.test/rows", "info": Object{"group": []any{Object{"name": "Main"}}}},
	}
	if canonical(normalized) != canonical(want) {
		t.Fatalf("got %s\nwant %s", raw(normalized), raw(want))
	}
}

func TestLoaderHTMLProjection(t *testing.T) {
	loader := Object{
		"type": "html", "items": "article",
		"fields": Object{
			"id":    Object{"attr": "id"},
			"title": []any{Object{"name": "b", "icon": Object{"select": "img", "attr": "src"}}, Object{"select": []any{"h2", "h1"}, "transform": "normalize_whitespace"}},
			"url":   Object{"select": "a", "attr": "href", "transform": "absolute_url"},
			"info": Object{
				"artists": Object{"items": "span", "fields": Object{"url": Object{"select": "", "attr": "data-url"}, "name": ""}},
				"rank":    Object{"value": "strong", "hidden": true},
			},
		},
		"metadata": Object{"title": "title", "url": Object{"select": "link", "attr": "href"}},
	}
	parse, err := compileLoaderFormat(loader, "https://base.test", nil, false)
	if err != nil {
		t.Fatal(err)
	}
	body := []byte(`<title>Top</title><link href="/feed"><article id="/opaque"><h1>A   title</h1><img src="/a.png"><b>Owner</b><a href="post">x</a><strong>7</strong><span data-url="/b">B</span><span>C</span></article>`)
	result, err := parse(t.Context(), body, "https://request.test/list/page", nil)
	if err != nil {
		t.Fatal(err)
	}
	normalized, err := normalizeFeedOutput(t.Context(), result)
	if err != nil {
		t.Fatal(err)
	}
	want := Object{"metadata": Object{"title": []any{"Top"}, "url": "https://base.test/feed"}, "items": []any{
		Object{"id": "/opaque", "title": []any{Object{"name": "Owner", "icon": "https://base.test/a.png"}, "A title"}, "url": "https://request.test/list/post",
			"info": Object{"artists": []any{Object{"name": "B", "url": "https://base.test/b"}, Object{"name": "C"}}, "rank": Object{"value": "7", "hidden": true}}},
	}}
	if canonical(normalized) != canonical(want) {
		t.Fatalf("got %s\nwant %s", raw(normalized), raw(want))
	}
}

func TestLoaderEmptySelection(t *testing.T) {
	for _, test := range []struct {
		format, input string
		empty         bool
	}{
		{"json", `{"rows":[]}`, true},
		{"json", `{"rows":null}`, false},
		{"json", `{}`, false},
		{"json", `{"rows":[{"title":"No URL"}]}`, false},
		{"html", `<div></div>`, true},
		{"html", `<rows><title>No URL</title></rows>`, false},
	} {
		t.Run(test.format+test.input, func(t *testing.T) {
			parse, err := compileLoaderFormat(Object{"type": test.format, "allowEmpty": true, "items": "rows", "fields": Object{"title": "title", "url": "url"}}, "", nil, false)
			if err != nil {
				t.Fatal(err)
			}
			result, err := parse(t.Context(), []byte(test.input), "", nil)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := normalizeFeedOutput(t.Context(), result); (err == nil) != test.empty {
				t.Fatalf("%v, %s", err, raw(result))
			}
		})
	}
}

func TestLoaderExpressionPolicy(t *testing.T) {
	for _, expression := range []string{"`invalid literal`", "constructor", `"__proto__"`, "items[].prototype", "map(&constructor, items)", "{value: items[0].__proto__}", strings.Repeat("a", 2001)} {
		if _, err := compileLoaderJSONSelector(expression, "loader.fields.title"); err == nil {
			t.Fatalf("accepted %q", expression)
		}
	}
	for expression, want := range map[string]any{
		"'constructor'":                        "constructor",
		"'\\\\'":                               "\\",
		"`\"string\"`":                         "string",
		"contains(`[{\"a\":1}]`, `{\"a\":1}`)": true,
	} {
		selectValue, err := compileLoaderJSONSelector(expression, "title")
		if err != nil {
			t.Fatalf("%s: %v", expression, err)
		}
		if got, err := selectValue(t.Context(), nil); err != nil || got != want {
			t.Fatalf("%s: got %v, %v, want %v", expression, got, err, want)
		}
	}
	for _, expression := range []string{"find_first('a', 'a', `4`)", "pad_left('a', `16777217`)"} {
		selectValue, err := compileLoaderJSONSelector(expression, "title")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := selectValue(t.Context(), nil); err == nil {
			t.Fatalf("expected invalid arguments: %s", expression)
		}
	}
	for _, loader := range []Object{
		{"type": "json", "metadata": Object{"title": Object{"template": "{{ item.name }}"}}},
		{"type": "html", "fields": Object{"title": Object{"template": "{{ item.name }}"}}},
		{"type": "json", "fields": Object{"info": Object{"prototype": "x"}}},
	} {
		if _, err := compileLoaderFormat(loader, "", nil, false); err == nil {
			t.Fatalf("accepted invalid loader: %s", raw(loader))
		}
	}
}

func TestLoaderWidgetEmbeddedJSON(t *testing.T) {
	parse, err := compileLoaderFormat(Object{
		"type": "json", "embeddedJson": Object{"select": "script"},
		"fields": Object{"info": "sort_by(@, &id)[0].name", "title": "[0].name", "url": "[0].url", "missing": "absent"},
	}, "https://base.test", nil, true)
	if err != nil {
		t.Fatal(err)
	}
	input := []byte(`<script>[{"id":2,"name":"B","url":"/path"},{"id":1,"name":"A"}]</script><script>invalid</script>`)
	want := Object{"title": "B", "info": "A", "url": "/path", "missing": nil}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := parse(ctx, input, "", nil); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	for _, input := range []string{"<div/>", "<script> </script>", "<script>window.state = 1</script><script>[]</script>"} {
		if _, err := parse(t.Context(), []byte(input), "", nil); err == nil {
			t.Fatalf("accepted %s", input)
		}
	}
	for i := range 8 {
		t.Run(fmt.Sprint(i), func(t *testing.T) {
			t.Parallel()
			output, err := parse(t.Context(), input, "", nil)
			if err != nil || canonical(output) != canonical(want) {
				t.Fatalf("got %s, %v", raw(output), err)
			}
		})
	}
}

func TestLoaderJMESPathExpansionBudget(t *testing.T) {
	// Both expressions would allocate over 16 MiB from small input values.
	input := Object{"separator": strings.Repeat("a", 1024), "text": strings.Repeat("x", 16386)}
	parts := make([]any, 16386)
	for i := range parts {
		parts[i] = ""
	}
	input["parts"] = parts
	for _, expression := range []string{"join(separator, parts)", "replace(text, 'x', separator)", "replace(text, '', separator)"} {
		read, err := compileLoaderJSONSelector(expression, "test")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := read(t.Context(), input); err == nil || !strings.Contains(err.Error(), "16 MiB") {
			t.Fatalf("%s: %v", expression, err)
		}
	}
	for _, step := range []struct {
		name string
		args []any
		want string
	}{
		{"join", []any{":", []any{"a", "bc"}}, "a:bc"},
		{"replace", []any{"abc", "", "X", float64(1)}, "Xabc"},
		{"replace", []any{"aaa", "a", "xy", float64(1)}, "xyaa"},
		{"replace", []any{"aa", "aa", "x"}, "x"},
	} {
		calls := loaderJSONCalls{newLoaderBudget(t.Context())}
		calls.remainingBytes = len(step.want)
		got, err := calls.CallFunction(step.name, step.args)
		if err != nil || got != step.want {
			t.Fatalf("%s: %v, %v", step.name, got, err)
		}
		if _, err := calls.CallFunction(step.name, step.args); err == nil {
			t.Fatalf("%s did not accumulate output", step.name)
		}
	}
}

func TestLoaderNestedProjectionBudget(t *testing.T) {
	// Each field references the same nested object 128 times. Neither the
	// document nor an individual field exceeds the limit on its own.
	expression := "[" + strings.Repeat("data,", 127) + "data]"
	parse, err := compileLoaderFormat(Object{"type": "json", "fields": Object{"a": expression, "b": expression}}, "", nil, true)
	if err != nil {
		t.Fatal(err)
	}
	body := []byte(`{"data":{"nested":["` + strings.Repeat("x", 65536) + `"]}}`)
	if _, err := parse(t.Context(), body, "", nil); err == nil || !strings.Contains(err.Error(), "16 MiB") {
		t.Fatalf("repeated subtree: %v", err)
	}

	ctx, cancel := context.WithCancel(t.Context())
	budget := newLoaderBudget(ctx)
	budget.remainingFields = 3
	nested := []any{Object{"value": true}, Object{"value": false}}
	if err := budget.value(nested); err == nil || !strings.Contains(err.Error(), "fields") {
		t.Fatalf("nested field count: %v", err)
	}
	calls := loaderJSONCalls{newLoaderBudget(ctx)}
	cancel()
	if err := calls.value(nested); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	if _, err := calls.CallFunction("join", []any{"/", []any{"a", "b"}}); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}
