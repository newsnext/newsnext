package server

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"

	"newsnext/server/internal/feedvalue"
)

func TestRadarPathMatches(t *testing.T) {
	for _, tc := range []struct {
		pattern string
		path    string
		want    Object
	}{
		{"/", "/", Object{}},
		{"/", "//", nil},
		{"/users/", "/Users", Object{}},
		{"/users/private", "/users/private//", nil},
		{"/users/:id", "/Users/Alice%20Smith/", Object{"id": "Alice Smith"}},
		{"/users/:id", "/users/a+b%2Fc", Object{"id": "a+b/c"}},
		{"/users/:id", "/users/%E5%BC%A0", Object{"id": "张"}},
		{"/users/:id", "/users/%FF", nil},
		{"/users/:id", "/users/%zz", nil},
		{"/users/:id", "/users/", nil},
		{"/users/:id", "/files/a", nil},
		{"/users/:id", "/users/a/b", nil},
		{"/users/:id?", "/users", Object{}},
		{"/users/:id?", "/users/admin", Object{"id": "admin"}},
		{"/users/:id?", "/users/a/b", nil},
		{"/:lang?/users/:id", "/users/42", Object{"id": "42"}},
		{"/:lang?/users/:id", "/en/users/42", Object{"lang": "en", "id": "42"}},
		{"/:a?/:b?", "/x", Object{"a": "x"}},
		{"/files/*", "/files/", nil},
		{"/files/*", "/files/a", Object{}},
		{"/files/*", "/files/a/b", nil},
		{"/files/*parts", "/files/a/b%2Fc", Object{"parts": "a/b/c"}},
		{"/files/*parts", "/files/a/b%2Fc/", Object{"parts": "a/b/c/"}},
		{"/:locale/*topic", "/us/US/", Object{"locale": "us", "topic": "US/"}},
		{"/:locale?/*topic", "/us/US/", Object{"locale": "us", "topic": "US/"}},
		{"/files/*parts", "/files/a//b", nil},
		{"/files/*parts", "/files/", nil},
		{"/**", "/", Object{}},
		{"/files/**", "/files/", Object{}},
		{"/files/**", "/files/a/b", Object{}},
		{"/timeline/*/:feedId/**", "/timeline/all/123", Object{"feedId": "123"}},
		{"/**/list-:listId/**", "/foo/bar/list-123/x/y", Object{"listId": "123"}},
		{"/**/list-:listId/**", "/list-123/list-456", Object{"listId": "123"}},
		{"/**/list-:listId/**", "/list-", nil},
		{"/**/list-:listId/*tail", "/list-1/a/b", Object{"listId": "1", "tail": "a/b"}},
		{"/**/list-:listId/*tail", "/list-1", nil},
		{"/**/list-:listId/*tail", "/list-1/bad%zz/list-2/a%2Fb/c", Object{"listId": "2", "tail": "a/b/c"}},
		{"/**/*tail", "/bad%FF/a/b", Object{"tail": "a/b"}},
		{"/**/*tail", "/a/bad%FF", nil},
		{"/:name.txt", "/file.txt.TXT", Object{"name": "file.txt"}},
		{"/:section-:page", "/topic-daily", Object{"section": "topic", "page": "daily"}},
		{"/:name([a-z]+)-:tag([0-9-]+)", "/abc-12-34", Object{"name": "abc", "tag": "12-34"}},
		{"/:name-:tag([a-z]+-[a-z]+)?", "/abc-def-ghi", Object{"name": "abc", "tag": "def-ghi"}},
		{`/:section-:page(\d+)`, "/topic-daily", nil},
		{`/:section-:page(\d+)`, "/topic-daily-12", Object{"section": "topic-daily", "page": "12"}},
		{`/:section-hot-:page(\d+)`, "/topic-daily-HOT-42", Object{"section": "topic-daily", "page": "42"}},
		{`/:section-postdate-:page(\d+)?`, "/topic-daily-postdate", Object{"section": "topic-daily"}},
		{`/:section-postdate-:page(\d+)?`, "/topic-daily-postdate-12", Object{"section": "topic-daily", "page": "12"}},
		{`/:section-postdate-:page(\d+)?`, "/topic-daily-postdate-x", nil},
		{`/:section-postdate-:page(\d+)?`, "/topic-daily-postdate-", nil},
		{`/:section-:page(\d+)?`, "/nba-2k", Object{"section": "nba-2k"}},
		{`/:section-:page(\d+)?`, "/nba-2k-3", Object{"section": "nba-2k", "page": "3"}},
		{`/:section-:page(\d+)?`, "/", nil},
		{`/:year(\d{4})-:month(\d{2})?`, "/2026", Object{"year": "2026"}},
		{`/:year(\d{4})-:month(\d{2})?`, "/2026-01", Object{"year": "2026", "month": "01"}},
		{`/:year(\d{4})-:month(\d{2})?`, "/2026-1", nil},
		{"/list-:id?", "/list", Object{}},
		{"/list-:id?", "/list-12", Object{"id": "12"}},
		{"/list-:id?", "/list-", nil},
		{"/files/:name.:ext?", "/files/v2.tar.gz", Object{"name": "v2.tar", "ext": "gz"}},
		{"/files/:name.:ext?", "/files/README", Object{"name": "README"}},
		{`/**/list-:id(\d+)?/entries`, "/x/list/entries", Object{}},
		{`/:section-:page(\d+)`, "/nba-2k", nil},
		{`/:section-:page(\d+)`, "/nba-", nil},
		{`/:section-:page(\d+)`, "/-12", nil},
		{`/:year(\d{4})-:month(0[1-9]|1[0-2])`, "/2026-12", Object{"year": "2026", "month": "12"}},
		{`/:year(\d{4})-:month(0[1-9]|1[0-2])`, "/2026-13", nil},
		{`/:id(\d+).html`, "/12.HTML", Object{"id": "12"}},
		{`/:id(\d+).html`, "/a12.html", nil},
		{`/:name.:ext`, "/v2.tar.gz", Object{"name": "v2.tar", "ext": "gz"}},
		{`/:name.:ext`, "/abc", nil},
		{`/:id(\d+)?/:name?`, "/profile", Object{"name": "profile"}},
		{`/:id(\d+)?/:name?`, "/123", Object{"id": "123"}},
		{`/:id(\d+)?`, "/", Object{}},
		{`/:id(\d+)?`, "/abc", nil},
		{`/**/list-:id(\d+)/**`, "/list-test/list-42/pending", Object{"id": "42"}},
		{`/:slug(^[a-z]+$)-:page(^\d+$)`, "/abc-123", Object{"slug": "abc", "page": "123"}},
		{`/:lang([a-z]{2})-:name`, "/en-topic-daily", Object{"lang": "en", "name": "topic-daily"}},
		{`/:name([a-z()]+)-:ext`, "/docs(v)-html", Object{"name": "docs(v)", "ext": "html"}},
		{`/:name(\([a-z]+\))-:ext`, "/(docs)-html", Object{"name": "(docs)", "ext": "html"}},
		{`/:slug([a-z]+)-:num(\d+)`, "/abc-123/other", nil},
		{`/:slug([a-z]+)-:num(\d+)`, "/ABC-123", nil},
		{`/:name-:num(\d+)`, "/News%20Hub-123", Object{"name": "News Hub", "num": "123"}},
		{`/:name-:num(\d+)`, "/%zz-123", nil},
	} {
		pattern, err := compileRadarPath(t.Context(), tc.pattern)
		if err != nil {
			t.Errorf("%q: %v", tc.pattern, err)
		} else if got, err := pattern.match(t.Context(), radarPathParts(tc.path)); err != nil {
			t.Errorf("%q matching %q: %v", tc.pattern, tc.path, err)
		} else if !reflect.DeepEqual(got, tc.want) {
			t.Errorf("%q matching %q: got %#v, want %#v", tc.pattern, tc.path, got, tc.want)
		}
	}
}

func TestRadarPathLookaheadAfterRequiredPrefix(t *testing.T) {
	long := strings.Repeat("1", feedvalue.MaxRegexInput+1)
	p, err := compileRadarPath(t.Context(), `/users/:name/:locale?/:id(\d+)/**`)
	if err != nil {
		t.Fatal(err)
	}
	for path, want := range map[string]Object{
		"/other/name/en/" + long: nil,
		"/users/" + long + "/42": {"name": long, "id": "42"},
		"/users/user/en/42/etc":  {"name": "user", "locale": "en", "id": "42"},
	} {
		got, err := p.match(t.Context(), radarPathParts(path))
		if err != nil || !reflect.DeepEqual(got, want) {
			t.Errorf("unexpected match for %.32q: %.64v, %v", path, got, err)
		}
	}
}

func TestRadarPathRepeatedSeparators(t *testing.T) {
	slug := strings.Repeat("t-", 724) + "x"
	file := strings.Repeat("a.", 1024) + "0"
	for _, tc := range []struct {
		pattern, value string
		want           Object
	}{
		{`/:section-:page(\d+)?`, slug, Object{"section": slug}},
		{"/:section-:page([0-9]+)", slug, nil},
		{"/:name.:ext([a-z]+)?", file, Object{"name": file}},
		{`/:section-hot-:page(\d+)?`, slug + "-HOT-42", Object{"section": slug, "page": "42"}},
	} {
		p, err := compileRadarPath(t.Context(), tc.pattern)
		if err != nil {
			t.Fatal(err)
		}
		got, err := p.match(t.Context(), []string{tc.value})
		if err != nil || !reflect.DeepEqual(got, tc.want) {
			t.Errorf("%s: unexpected match %.64v, %v", tc.pattern, got, err)
		}
	}
}

func TestRadarConstraintSpecificity(t *testing.T) {
	paths, err := compileRadarPatterns(t.Context(), []string{`/:section-:page(\d+)?`, "/:slug", `/:id(\d+)`}, "paths")
	if err != nil {
		t.Fatal(err)
	}
	rule := radarRule{include: paths}
	for path, want := range map[string]Object{
		"/123":      {"id": "123"},
		"/nba-2k":   {"slug": "nba-2k"},
		"/nba-2k-3": {"section": "nba-2k", "page": "3"},
	} {
		got, _, err := rule.match(t.Context(), radarLocation{path: radarPathParts(path)})
		if err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(got, want) {
			t.Errorf("%q: got %#v, want %#v", path, got, want)
		}
	}
}

func TestRadarPathSyntax(t *testing.T) {
	for _, pattern := range []string{
		"", "users", "/a//b", "/:", "/:9id", "/*9name", "/:id/:id", "/:id/*id", "/:__proto__",
		"/users{/:id}", "/:section-1{:rest}", "/:id(.*)", "/:name:ext", "/files/*rest/edit",
		"/:section-#", "/:id()", "/:id(abc", "/:id((a|b))", "/:id([z-a])", "/:id(abc|)", "/:id(abc)-:id",
		"/:section-postdate{-:page}", "/:a-:constructor", "/:id(?=x)", "/:id(?:x)",
		"/foo*", "/**name", "/:id#", "/:id??", "/list:id?", "/:id.html?", "/:section-#x",
		"/-:id?", "/:id-:id?", "/:id?-:page?", "/:section-:page?-more",
		"/" + strings.Repeat("a", 64<<10),
	} {
		if _, err := compileRadarPath(t.Context(), pattern); err == nil {
			t.Errorf("accepted invalid pattern %q", pattern)
		}
	}
}

func TestRadarSingleWildcardBeatsRemainder(t *testing.T) {
	for _, patterns := range [][]string{{"/files/*tail", "/files/*"}, {"/files/*", "/files/*tail"}} {
		paths, err := compileRadarPatterns(t.Context(), patterns, "paths")
		if err != nil {
			t.Fatal(err)
		}
		rule := radarRule{include: paths}
		for path, want := range map[string]Object{
			"/files/one":     {},
			"/files/one/two": {"tail": "one/two"},
		} {
			got, _, err := rule.match(t.Context(), radarLocation{path: radarPathParts(path)})
			if err != nil || !reflect.DeepEqual(got, want) {
				t.Fatalf("%v matching %s: %v, %v", patterns, path, got, err)
			}
		}
	}
}

func TestRadarPathCancellationAndBudget(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := compileRadarPatterns(ctx, []string{"/"}, "paths"); !errors.Is(err, context.Canceled) {
		t.Fatalf("compile after cancellation: %v", err)
	}
	p, err := compileRadarPath(t.Context(), "/**/files/:id")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := p.match(ctx, []string{"files", "1"}); !errors.Is(err, context.Canceled) {
		t.Fatalf("match after cancellation: %v", err)
	}
	budget := 1
	if _, err := p.suffixMatches(t.Context(), []string{"files", "1"}, &budget); !errors.Is(err, errRadarPathLimit) {
		t.Fatalf("lookahead budget: %v", err)
	}
	s, err := parseRadarSegment(":name-:page")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.match(t.Context(), "news-1", nil, &budget); !errors.Is(err, errRadarPathLimit) {
		t.Fatalf("segment budget: %v", err)
	}
}

func TestRadarDoesNotCacheIncompletePlan(t *testing.T) {
	paths, err := compileRadarPatterns(t.Context(), []string{`/:id(\d+)`}, "paths")
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range []*radarRule{{include: paths}, {exclude: paths}} {
		index := radarIndex{matcher: radarMatcher{"example.test": {r}}}
		app := &Server{catalog: &catalog{radar: index}}
		url := "https://example.test/" + strings.Repeat("1", feedvalue.MaxRegexInput+1)
		_, _, err := app.radarPlan(t.Context(), url)
		if !errors.Is(err, feedvalue.ErrRegexInputLimit) || len(app.radarPlans.entries) != 0 {
			t.Fatalf("expected an uncached match error, got %v and %d entries", err, len(app.radarPlans.entries))
		}
	}
}

func BenchmarkRadarPath(b *testing.B) {
	for _, tc := range []struct{ name, pattern, path string }{
		{"Plain", "/users/:id", "/users/alice"},
		{"Optional", "/trending/:language?", "/trending/go"},
		{"SuffixPresent", `/:section-postdate-:page(\d+)?`, "/topic-daily-postdate-12"},
		{"SuffixAbsent", `/:section-postdate-:page(\d+)?`, "/topic-daily-postdate"},
		{"Glob", "/**/list-:listId/**", "/timeline/all/list-42/pending"},
	} {
		b.Run(tc.name, func(b *testing.B) {
			ctx := b.Context()
			p, err := compileRadarPath(ctx, tc.pattern)
			if err != nil {
				b.Fatal(err)
			}
			b.ReportAllocs()
			for b.Loop() {
				got, err := p.match(ctx, radarPathParts(tc.path))
				if err != nil || got == nil {
					b.Fatal("expected a match", err)
				}
			}
		})
	}
}
