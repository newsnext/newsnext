package server

import (
	"math"
	"strings"
	"testing"
)

func TestLoaderItemSchema(t *testing.T) {
	if err := initializeContracts(); err != nil {
		t.Fatal(err)
	}
	item := Object{
		"id": "item", "title": []any{"Post", Object{"name": "Alice", "url": "/a"}}, "url": "/post", "publishedAt": int64(123),
		"info":  Object{"author": Object{"name": "Alice"}, "team": []any{Object{"name": "Bob"}}, "price": Object{"value": 0, "hidden": false, "text": ""}, "available": true},
		"stats": Object{"score": -2, "likes": 0}, "mark": Object{"src": "/photo"},
		"content": Object{"text": "Post", "pictures": []any{"/photo"}},
	}
	schema := schemas["feed.loaderItem"]
	if err := schema.Validate(item); err != nil || !checkLoaderItem(item) {
		t.Fatalf("valid rich item missed the fast check: %v", err)
	}
	// Exercise the same nested mutations against the fast check and the
	// full library. Walk each original child exactly once.
	var visit func(any)
	compare := func(path string) {
		t.Helper()
		err := schema.Validate(item)
		if checkLoaderItem(item) != (err == nil && canonical(item) == canonical(normalizeNewsItem(item))) {
			t.Fatalf("checks disagree at %s: %v", path, err)
		}
		if (validateNormalizedItem(item) == nil) != (err == nil) {
			t.Fatalf("schema fallback disagrees at %s: %v", path, err)
		}
	}
	replacements := []any{nil, true, -1, 0, math.NaN(), math.Inf(1), "", "\u3000", "ok", Object{}, []any{}}
	visit = func(value any) {
		switch v := value.(type) {
		case Object:
			for key, prev := range v {
				for _, next := range replacements {
					v[key] = next
					compare(key)
				}
				v[key] = prev
				visit(prev)
			}
			v["bad.key"] = true
			compare("bad.key")
			delete(v, "bad.key")
		case []any:
			for i, prev := range v {
				for _, next := range replacements {
					v[i] = next
					compare("array element")
				}
				v[i] = prev
				visit(prev)
			}
		}
	}
	visit(item)
}

func TestLoaderItemFallback(t *testing.T) {
	// Constraints added to the SDK must never be silently ignored by an
	// optimization for a smaller set of keywords.
	for _, field := range []Object{
		{"type": "string", "maxLength": 3},
		{"type": "string", "pattern": "^yes$"},
	} {
		def := Object{"type": "object", "properties": Object{"value": field}, "additionalProperties": false}
		schema, err := compileContract("item.fallback", def)
		if err != nil {
			t.Fatal(err)
		}
		check := buildItemCheck("", def)
		for _, value := range []string{"yes", "longer"} {
			item := Object{"value": value}
			if check(item) || (schema.Validate(item) == nil) != (value == "yes") {
				t.Fatalf("expected schema validation for %v on %q", field, value)
			}
		}
	}
}

func TestLoaderOutputDiagnostics(t *testing.T) {
	for _, test := range []struct {
		field   string
		value   any
		message string
	}{
		{"title", []any{"\uFEFF\u3000\v"}, "title[0] must be a non-empty string"},
		{"url", "\u2028\u00a0", "url must be a non-empty string"},
		{"info", Object{"constructor": 42}, "info contains an invalid key"},
		{"info", Object{"1": Object{"value": math.NaN()}}, "info.1.value must be a finite scalar"},
		{"info", Object{"author": Object{"name": "Alice", "unknown": 1}}, "info.author.unknown is not supported"},
		{"info", Object{"price": Object{"value": 42, "zzz": 1}}, "info.price.zzz is not supported"},
		{"content", Object{"text": "a", "markdown": "b"}, "content cannot contain both text and markdown"},
		{"content", Object{"pictures": "\u3000"}, "content.pictures[0] must be a non-empty string"},
		{"stats", Object{"score": math.Inf(-1)}, "stats.score must be a finite number"},
	} {
		item := Object{"title": "Title", "url": "/test", test.field: test.value}
		_, err := normalizeFeedOutput(t.Context(), Object{"items": []any{item}})
		if err == nil || !strings.HasSuffix(err.Error(), "items[0]."+test.message) {
			t.Errorf("%s: got %v", test.message, err)
		}
	}
}
