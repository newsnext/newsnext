package server

import (
	"context"
	"errors"
	"strings"
	"testing"
)

func TestJSONSelectors(t *testing.T) {
	fields := Object{
		"zero": "zero || other", "fallback": "missing || blank || disabled || obj || list || other",
		"last": "disabled || blank", "literal": `a\.constructor`, "index": "nested.0.key",
		"selected": `posts.#(category=="hot" && ad!=~* || pinned)#.title`,
		"codes":    `posts.#(ad==0 || ad==~null)#|#(code)#.code`,
		"pictures": `posts.#.images|@flatten|#(type=="photo")#.src`,
		"limit":    "list || nested|@take:1",
		"quoted":   `posts.#(title=="a)# || \"b\"")#.code`,
		"complex":  "nested.1", "typed": "posts.#(ad!=0)#.title",
	}
	parse, err := compileTestProjection(Object{"type": "json", "fields": fields})
	if err != nil {
		t.Fatal(err)
	}
	body := []byte(` {"zero":0,"blank":"","disabled":false,"obj":{ },"list":[ ],"other":"ok","a.constructor":"safe",
 "nested":[{"key":"value"},{"key":["hello"]}],
 "posts":[{"title":"A","category":"hot","code":1,"images":[{"type":"photo","src":"one"},{"type":"text"}]},
 {"title":"B","category":"hot","code":0,"ad":0},{"title":"C","code":2,"ad":"0"},
 {"title":"D","pinned":true,"ad":1,"images":[{"type":"photo","src":"two"}]},
 {"title":"a)# || \"b\"","code":3,"ad":null}]} `)
	want := Object{"zero": 0, "fallback": "ok", "last": "", "literal": "safe", "index": "value",
		"selected": []any{"A", "D"}, "codes": []any{1, 0, 2, 3}, "pictures": []any{"one", "two"},
		"limit": []any{Object{"key": "value"}}, "quoted": []any{3}, "complex": Object{"key": []any{"hello"}},
		"typed": []any{"D"}}
	got, err := parse(t.Context(), body, "", nil)
	clear(body)
	if err != nil || canonical(got) != canonical(want) {
		t.Fatalf("got %s, %v, want %s", raw(got), err, raw(want))
	}
}

func TestJSONInvalidSelectors(t *testing.T) {
	for _, s := range []string{
		"", "rows[0]", "title ||", "x.#(b=='unfinished)#", "a.#(b==1e400)#",
		"@pretty", "a|@dig", "a|@take:0", "a|@take:100001", strings.Repeat("x", 2001),
		"constructor", "__proto__", "a.#.prototype", "a || b.__proto__",
		"a.#(nested.prototype)#", "x.#(items.#(prototype))#", "x.#(name=='ok' || constructor)#",
		"a.*", "x.#(constr?ctor>=1)#", "x|@join|proto*", "x.#(name%'test')#.__pro*",
		"{'constructor':id}", "{a:[items.#.{name:__proto__}]}", "{a:{constructor:items.#}}",
	} {
		if _, err := compileLoaderJSONSelector(s, "loader.items"); err == nil || !strings.Contains(err.Error(), "Invalid JSON selector at loader.items") {
			t.Errorf("accepted %q or missing location: %v", s, err)
		}
	}
}

func TestJSONRowIsolation(t *testing.T) {
	loader := Object{"type": "json", "items": "groups.#.items|@flatten", "fields": Object{
		"title": "title", "id": "id", "url": Object{"template": "/{{ item.id }}/{{ item['a.b'] }}/{{ item.profile.name }}"},
		"content": Object{"text": "text", "thumbnail": "image"},
		"info":    Object{"authors": Object{"items": "authors|@reverse", "fields": Object{"name": "name", "id": "id", "url": "uri", "icon": "image"}}},
	}}
	parse, err := compileLoaderFormat(loader, "https://example.test", nil)
	if err != nil {
		t.Fatal(err)
	}
	const data = `{"groups":[{"items":[{"id":"1","title":"one","text":"first","image":"abc","a.b":"A","profile":{"name":"alice"},"authors":[{"id":"A","name":"Alice","uri":"/alice","image":"/pic"}]}]},{"items":[{"id":"2","title":"two","a.b":"B","profile":{"name":"bob"},"authors":[{"name":"Bob"}]}]}]}`
	for range 4 {
		t.Run("shared", func(t *testing.T) {
			t.Parallel()
			body := []byte(data)
			result, err := parse(t.Context(), body, "", nil)
			if err != nil {
				t.Fatal(err)
			}
			clear(body)
			rows := array(result["items"])
			if len(rows) != 2 {
				t.Fatal(result)
			}
			a, b := object(rows[0]), object(rows[1])
			author := object(array(object(a["info"])["authors"])[0])
			next := object(array(object(b["info"])["authors"])[0])
			if a["url"] != "https://example.test/1/A/alice" || b["url"] != "https://example.test/2/B/bob" ||
				author["name"] != "Alice" || author["url"] != "https://example.test/alice" ||
				next["name"] != "Bob" || next["url"] != nil || next["id"] != nil ||
				object(b["content"])["text"] != nil || array(b["title"])[0] != "two" {
				t.Fatal(result)
			}
		})
	}
}

func TestJSONRowLimits(t *testing.T) {
	read, err := compileLoaderJSON(Object{"items": "#(ad!=~*)#"}, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	n := 0
	_, _, err = read(ctx, []byte(`[{},{"ad":true},{}]`), func(any) error {
		n++
		cancel()
		return nil
	})
	if n != 1 || !errors.Is(err, context.Canceled) {
		t.Fatal(n, err)
	}
	parse, err := compileLoaderFormat(Object{"type": "json", "items": "list", "fields": Object{"title": "title", "url": "url"}}, "", nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := parse(t.Context(), []byte(`{"list":[`+strings.Repeat("{},", 100000)+`{}]}`), "", nil); err == nil || !strings.Contains(err.Error(), "100000 rows") {
		t.Fatal(err)
	}
}

func TestJSONProjectionOwnership(t *testing.T) {
	parse, err := compileLoaderFormat(Object{"type": "json", "fields": Object{
		"title": "title", "url": Object{"template": "/{{ item.profile.ids[0] }}/{{ item.profile.ids.length }}"},
		"content": Object{"pictures": "photos"},
		"info":    Object{"original": "photos"},
	}}, "https://example.test", nil)
	if err != nil {
		t.Fatal(err)
	}
	// Reading the nested ID must not decode the unrelated out-of-range number.
	body := []byte(`[{"title":"Test","profile":{"ids":[7],"unused":1e400},"photos":["/photo"]}]`)
	result, err := parse(t.Context(), body, "", nil)
	if err != nil {
		t.Fatal(err)
	}
	item := object(array(result["items"])[0])
	if item["url"] != "https://example.test/7/1" ||
		array(object(item["content"])["pictures"])[0] != "https://example.test/photo" ||
		array(object(item["info"])["original"])[0] != "/photo" {
		t.Fatal(result)
	}
}

func TestJSONStrictInput(t *testing.T) {
	parse, err := compileTestProjection(Object{"type": "json", "fields": Object{"value": "v"}})
	if err != nil {
		t.Fatal(err)
	}
	for _, data := range []string{`{"v":"ok","bad":}`, `{"v":1} {}`, `{"v":1e400}`} {
		if _, err := parse(t.Context(), []byte(data), "", nil); err == nil {
			t.Errorf("accepted %s", data)
		}
	}
	for _, data := range []string{"{\"v\":\"\xff\"}", `{"v":"\ud800"}`} {
		out, err := parse(t.Context(), []byte(data), "", nil)
		if err != nil || out["value"] != "\ufffd" {
			t.Errorf("invalid unicode: %q, %v", out, err)
		}
	}
}

func TestJSONStringFilterBeforeTemplate(t *testing.T) {
	parse, err := compileLoaderFormat(Object{
		"type": "json", "items": "data.list.#(symbol!%'')#",
		"fields": Object{"title": "name", "url": Object{"select": "symbol", "template": "/S/{{ field.value }}"}},
	}, "https://example.test", nil)
	if err != nil {
		t.Fatal(err)
	}
	body := []byte(`{"data":{"list":[{"name":"A"},{"name":"B","symbol":null},{"name":"C","symbol":false},
		{"name":"D","symbol":""},{"name":"E","symbol":0},{"name":"F","symbol":"ABC"}]}}`)
	result, err := parse(t.Context(), body, "", nil)
	if err != nil {
		t.Fatal(err)
	}
	items := array(result["items"])
	if len(items) != 1 || object(items[0])["url"] != "https://example.test/S/ABC" {
		t.Fatal(result)
	}
}

func TestJSONProjectionRows(t *testing.T) {
	// Reusing the batch must not expose the preceding row on scalar inputs.
	parse, err := compileTestProjection(Object{
		"type": "json", "items": "rows",
		"fields": Object{"first": "0", "raw": "@this", "nested": "1.#.{'label':name,ids:tags.#.id}"},
	})
	if err != nil {
		t.Fatal(err)
	}
	body := []byte(`{"rows":[[1,[{"name":"O'Reilly","tags":[{"id":7}]}]],"[42]",null,[2,[]]]}`)
	got, err := parse(t.Context(), body, "", nil)
	clear(body)
	if err != nil {
		t.Fatal(err)
	}
	rows := array(got["items"])
	want := []any{Object{"label": "O'Reilly", "ids": []any{7}}}
	if len(rows) != 4 || object(rows[0])["first"] != float64(1) || canonical(object(rows[0])["nested"]) != canonical(want) ||
		object(rows[1])["first"] != nil || object(rows[1])["raw"] != "[42]" || object(rows[2])["first"] != nil ||
		object(rows[3])["first"] != float64(2) || canonical(object(rows[3])["nested"]) != "[]" {
		t.Fatal(got)
	}
}

func TestJSONFromString(t *testing.T) {
	parse, err := compileTestProjection(Object{"type": "json", "fields": Object{"value": "payload|@fromstr"}})
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range []string{`{"payload":"42 trailing"}`, `{"payload":{"x":1}}`, `{"payload":"[] []"}`} {
		if _, err := parse(t.Context(), []byte(s), "", nil); err == nil || !strings.Contains(err.Error(), "loader.fields.value") {
			t.Errorf("invalid payload %s: %v", s, err)
		}
	}
}

func TestJSONConstructedRows(t *testing.T) {
	first := Object{"name": "first", "link": "/a", "id": 1, "text": "x"}
	last := Object{"name": "last", "link": "/b", "id": 2, "text": "y"}
	posts := []any{first, last}
	group := Object{"items": posts, "entries": []any{Object{"post": first}, Object{"post": last}}}
	input := Object{"payload": string(raw(posts)), "rows": posts, "groups": []any{group}}
	for _, items := range []string{`payload|@fromstr|@reverse`, `rows.#.{name,link,id,text}`, `groups.#.items.#.{name,link,id,text,letters:tags.#}|@flatten`, `groups.#.entries.#.post|@flatten`} {
		loader := Object{"type": "json", "items": items, "fields": Object{"title": "name", "url": "link", "id": "id", "content": Object{"text": "text"}}}
		parse, err := compileLoaderFormat(loader, "https://example.test/", nil)
		if err != nil {
			t.Fatal(err)
		}
		body := raw(input)
		got, err := parse(t.Context(), body, "", nil)
		clear(body)
		if err != nil {
			t.Fatal(err)
		}
		rows := array(got["items"])
		if len(rows) != 2 {
			t.Fatal(got)
		}
		if strings.Contains(items, "@reverse") {
			rows[0], rows[1] = rows[1], rows[0]
		}
		if object(rows[0])["url"] != "https://example.test/a" || object(object(rows[1])["content"])["text"] != "y" {
			t.Fatal(got)
		}
	}
}

func TestJSONProjectionBudgets(t *testing.T) {
	project := func(expr string, body []byte) (any, error) {
		t.Helper()
		parse, err := compileTestProjection(Object{"type": "json", "fields": Object{"value": expr}})
		if err != nil {
			t.Fatal(err)
		}
		got, err := parse(t.Context(), body, "", nil)
		return got["value"], err
	}

	// A scalar count may cover more values than a materialized list.
	many := []byte("[" + strings.Repeat("1,", 1_000_001) + "1]")
	if n, err := project("#(==1)#|#", many); err != nil || n != float64(1_000_002) {
		t.Fatal(n, err)
	}
	if _, err := project("@reverse", many); err == nil || !strings.Contains(err.Error(), "1000000 fields") {
		t.Fatal(err)
	}

	// A long alias can grow a small input into a large intermediate array.
	input := []byte("[" + strings.Repeat(`{"v":1},`, 9000) + "{}]")
	if _, err := project("#.{"+strings.Repeat("x", 1900)+":v}|@reverse", input); err == nil || !strings.Contains(err.Error(), "16 MiB") {
		t.Fatal(err)
	}

	// Each computed member fits separately, but their combined output does not.
	input = []byte(`{"rows":[{"v":"` + strings.Repeat("x", 8<<20) + `"}]}`)
	if _, err := project("{one:rows.#.v,two:rows.#.v}", input); err == nil || !strings.Contains(err.Error(), "16 MiB") {
		t.Fatal(err)
	}
}

// Exercise selector projections without requiring a valid NewsItem in each fixture.
func compileTestProjection(loader Object) (loaderFormat, error) {
	fields := loaderFieldCompiler{item: true}
	project, err := fields.record(object(loader["fields"]), "projection", "loader.fields")
	if err != nil {
		return nil, err
	}
	// Fixtures target either item fields or the document returned for feed metadata.
	read, err := compileLoaderJSON(loader, fields.paths, fields.paths)
	if err != nil {
		return nil, err
	}
	return func(ctx context.Context, body []byte, url string, params Object) (Object, error) {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		scope := newLoaderScope(ctx, url, nil, params)
		if loader["items"] == nil {
			root, _, err := read(ctx, body, func(any) error { return nil })
			if err != nil {
				return nil, err
			}
			return project.project(scope, root)
		}
		rows := []any{}
		_, _, err := read(ctx, body, func(row any) error {
			item, err := project.project(scope, row)
			rows = append(rows, item)
			return err
		})
		return Object{"items": rows}, err
	}, nil
}
