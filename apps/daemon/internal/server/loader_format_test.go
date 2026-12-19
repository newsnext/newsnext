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
		"type": "json", "items": "data.#(ad==~null || ad!=1)#", "sortByTimestamp": true,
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

func TestLoaderFieldPolicy(t *testing.T) {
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

func TestLoaderEmbeddedJSON(t *testing.T) {
	const (
		first   = `<script>{"value":1}</script><script>invalid</script>`
		mixed   = `<script>{"value":"foo"}</script><script id="data">{"value":"Foo"}</script>`
		invalid = "Invalid embedded JSON"
		empty   = "content is empty"
	)
	large := Object{"padding": strings.Repeat("x", 500_000), "items": []any{Object{"id": 1}}}
	type example struct {
		name, selector, attr, html string
		want                       any
		issue                      string
	}
	cases := []example{
		{"literal script", "script#data", "", `<html><script id="data" type="application/json">{"text":"中文 &quot; <b>title</b>","items":[{"createdAt":"2026-10-09T11:42:37Z"}]}</script></html>`,
			Object{"text": "中文 &quot; <b>title</b>", "items": []any{Object{"createdAt": "2026-10-09T11:42:37Z"}}}, ""},
		{"decoded attribute", "[data-json]", "data-json", `<div data-json="{&quot;value&quot;:42}"></div><div data-json="invalid"></div>`, Object{"value": 42}, ""},
		{"large object", "script", "", "<script>" + string(raw(large)) + "</script>", large, ""},
		{"numeric overflow", "script", "", `<script>1e400</script>`, nil, "JSON number out of range"},
		{"lone surrogate", "script", "", `<script>{"text":"\ud800"}</script>`, Object{"text": "\ufffd"}, ""},
		{"missing selector", " ", "", "", nil, "requires a CSS selector"},
		{"missing element", "script", "", "<div></div>", nil, "element not found"},
		{"blank script", "script", "", "<script> </script>", nil, empty},
		{"missing attribute", "div", "data-json", "<div></div>", nil, empty},
		{"script assignment", "script", "", `<script>window.state = {"value":1}</script><script>[]</script>`, nil, invalid},
		{"JSON whitespace", "script", "", "<script> \n\t\r{\"value\":1}\n </script>", Object{"value": 1}, ""},
		{"literal NUL", "script", "", "<script>{\"text\":\"\x00\"}</script>", nil, invalid},
		{"leading NUL", "script", "", "<script>\x0042</script>", nil, invalid},
		{"escaped NUL", "script", "", `<script>{"text":"\u0000"}</script>`, Object{"text": "\x00"}, ""},
		{"first empty", "script", "", `<script></script><script>{"value":1}</script>`, nil, empty},
		{"first invalid", "script", "", `<script>invalid</script><script>{"value":1}</script>`, nil, invalid},
		{"first missing attribute", ".data", "data-json", `<div class="data"></div><div class="data" data-json="42"></div>`, nil, empty},
		{"first", "script:first", "", first, Object{"value": 1}, ""},
		{"eq", "script:eq(0)", "", first, Object{"value": 1}, ""},
		{"case sensitive", "script:contains(Foo)", "", mixed, Object{"value": "Foo"}, ""},
		{"selector alias", "script:matches(#data)", "", mixed, Object{"value": "Foo"}, ""},
		{"unsupported selector", "script:haschild(a)", "", mixed, nil, "haschild"},
		{"textarea", "textarea", "", `<textarea>["&amp;"]</textarea>`, []any{"&amp;"}, ""},
		{"table", "table > tr > td", "data-json", `<table><tr><td data-json="42"></td></tr></table>`, 42, ""},
	}
	for _, root := range []any{nil, 42, "text", []any{1, 2}, true, false} {
		html := "<script>" + string(raw(root)) + "</script>"
		cases = append(cases, example{fmt.Sprint("root ", root), "script", "", html, root, ""})
	}
	for _, space := range []string{"\ufeff", "\u00a0", "\u2003"} {
		payload := space + `{"value":1}` + space
		cases = append(cases,
			example{fmt.Sprintf("script %q", space), "script", "", "<script>" + payload + "</script>", nil, invalid},
			example{fmt.Sprintf("attribute %q", space), "div", "data-json", "<div data-json='" + payload + "'></div>", nil, invalid},
		)
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			config := Object{"select": test.selector}
			if test.attr != "" {
				config["attr"] = test.attr
			}
			parse, err := compileLoaderFormat(Object{
				"type": "json", "embeddedJson": config, "fields": Object{"value": "@this"},
			}, "", nil, true)
			var got Object
			if err == nil {
				got, err = parse(t.Context(), []byte(test.html), "", nil)
			}
			if test.issue != "" {
				if err == nil || !strings.Contains(err.Error(), test.issue) {
					t.Fatalf("got %v, want error containing %q", err, test.issue)
				}
				return
			}
			want := Object{"value": test.want}
			if err != nil || canonical(got) != canonical(want) {
				t.Fatalf("got %.200s, %v, want %.200s", raw(got), err, raw(want))
			}
		})
	}
}

func TestLoaderWidgetEmbeddedJSON(t *testing.T) {
	parse, err := compileLoaderFormat(Object{
		"type": "json", "embeddedJson": Object{"select": "script"},
		"fields": Object{"info": "1.name", "title": "0.name", "url": "0.url", "missing": "absent"},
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

func TestLoaderNestedProjectionBudget(t *testing.T) {
	// Two fields selecting the same subtree count twice toward serialized size.
	expression := "data"
	parse, err := compileLoaderFormat(Object{"type": "json", "fields": Object{"a": expression, "b": expression}}, "", nil, true)
	if err != nil {
		t.Fatal(err)
	}
	body := []byte(`{"data":{"nested":["` + strings.Repeat("x", 8<<20) + `"]}}`)
	if _, err := parse(t.Context(), body, "", nil); err == nil || !strings.Contains(err.Error(), "16 MiB") {
		t.Fatalf("repeated subtree: %v", err)
	}

	ctx, cancel := context.WithCancel(t.Context())
	budget := newLoaderScope(ctx, "", nil, nil)
	if err := budget.consumeFields(maxLoaderFields - 3); err != nil {
		t.Fatal(err)
	}
	nested := []any{Object{"value": true}, Object{"value": false}}
	if err := budget.value(nested); err == nil || !strings.Contains(err.Error(), "fields") {
		t.Fatalf("nested field count: %v", err)
	}
	cancel()
	if err := budget.value("x"); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}
