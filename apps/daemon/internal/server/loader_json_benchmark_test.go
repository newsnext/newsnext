package server

import (
	"fmt"
	"reflect"
	"strings"
	"testing"
)

// BenchmarkLoaderJSON measures one response through a compiled loader, including
// JSON validation, field projection, templates and URL resolution. No network,
// script runtime or local Source configuration is involved.
func BenchmarkLoaderJSON(b *testing.B) {
	for _, name := range []string{"slim", "wide", "nested", "fallback", "36kr", "flatten", "missing", "grouped", "entities"} {
		b.Run(name, func(b *testing.B) {
			loader, body, want := loaderJSONFixture(name)
			parse, err := compileLoaderFormat(loader, "https://example.test/", nil, false)
			if err != nil {
				b.Fatal(err)
			}
			ctx := b.Context()
			got, err := parse(ctx, body, "", nil)
			if err != nil {
				b.Fatal(err)
			}
			if !reflect.DeepEqual(got, want) {
				b.Fatalf("unexpected projection: %s", raw(got))
			}
			b.SetBytes(int64(len(body)))
			b.ReportAllocs()
			for b.Loop() {
				if _, err := parse(ctx, body, "", nil); err != nil {
					b.Fatal(err)
				}
			}
		})
	}
}

func loaderJSONFixture(name string) (Object, []byte, Object) {
	fields := Object{"title": "title", "url": "url"}
	loader := Object{"type": "json", "fields": fields}
	switch name {
	case "nested":
		fields["title"], fields["url"] = "article.title", "article.url"
	case "fallback":
		fields["title"] = "title || content"
	case "missing":
		loader["items"] = "#(is_ad==~null || is_ad!=1)#"
	case "entities":
		fields["info"] = Object{"authors": Object{"items": "authors", "fields": Object{
			"id":   Object{"select": "id", "template": "author:{{ field.value }}"},
			"name": "name", "url": Object{"select": "id", "template": "/author/{{ field.value }}"},
		}}}
	case "36kr":
		loader["items"] = "data.itemList.#(itemType==10)#"
		fields["title"] = "templateMaterial.widgetTitle"
		fields["url"] = Object{"select": "itemId", "template": "/p/{{ field.value }}"}
		fields["publishedAt"] = "templateMaterial.publishTime"
		fields["content"] = Object{"text": "templateMaterial.summary", "pictures": "templateMaterial.widgetImage"}
		fields["info"] = Object{"author": Object{"name": "templateMaterial.authorName"}}
	}
	var rows, items []any
	for i := range 50 {
		title, url := fmt.Sprintf("Article %d", i), fmt.Sprintf("https://example.test/%d", i)
		row := Object{"title": title, "url": url}
		item := Object{"title": []any{title}, "url": url}
		switch name {
		case "wide":
			for j := range 12 {
				row[fmt.Sprintf("unused%d", j)] = j
			}
			row["details"] = Object{"image": "https://example.test/images/thumbnail.jpg", "tags": []string{"A", "B", "C"}, "text": strings.Repeat("x", 200)}
		case "nested", "grouped":
			row = Object{"article": row}
		case "fallback":
			if i%2 == 0 {
				row["title"], row["content"] = "", title
			}
		case "missing":
			if i%5 == 4 {
				row["is_ad"] = 1
				rows = append(rows, row)
				continue
			}
			if i%2 == 0 {
				row["is_ad"] = 0
			}
		case "entities":
			row["authors"] = []any{Object{"id": 1, "name": "Ada"}, Object{"id": 2, "name": "Bob"}}
			item["info"] = Object{"authors": []any{
				Object{"id": "author:1", "name": "Ada", "url": "https://example.test/author/1"},
				Object{"id": "author:2", "name": "Bob", "url": "https://example.test/author/2"},
			}}
		case "36kr":
			id := fmt.Sprint(100 + i)
			timestamp := float64(1750000000000 + i)
			row = Object{"itemId": id, "itemType": 10, "templateMaterial": Object{
				"widgetTitle": title, "publishTime": timestamp, "summary": "Some summary here.",
				"widgetImage": "https://example.test/a.jpg", "authorName": "Editor",
			}}
			if i%5 == 4 {
				row["itemType"] = 11
				rows = append(rows, row)
				continue
			}
			item["url"] = "https://example.test/p/" + id
			item["publishedAt"] = timestamp
			item["content"] = Object{"text": "Some summary here.", "pictures": "https://example.test/a.jpg"}
			item["info"] = Object{"author": Object{"name": "Editor"}}
		}
		rows = append(rows, row)
		items = append(items, item)
	}
	var input any = rows
	if name == "flatten" || name == "grouped" {
		loader["items"] = "payload.commitsRefRoute.commitGroups.#.commits|@flatten"
		if name == "grouped" {
			loader["items"] = "payload.commitsRefRoute.commitGroups.#.commits.#.article|@flatten"
		}
		var groups []any
		for i := 0; i < len(rows); i += 5 {
			groups = append(groups, Object{"commits": rows[i : i+5]})
		}
		input = Object{"payload": Object{"commitsRefRoute": Object{"commitGroups": groups}}}
	}
	if name == "36kr" {
		input = Object{"data": Object{"itemList": rows}}
	}
	return loader, raw(input), Object{"items": items}
}
