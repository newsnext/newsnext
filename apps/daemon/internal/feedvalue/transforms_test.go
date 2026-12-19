package feedvalue

import (
	"context"
	"errors"
	"math"
	"strings"
	"testing"
	"time"
)

func TestFieldTransforms(t *testing.T) {
	type step = map[string]any
	for _, tc := range []struct{ input, transform, want any }{
		{"<b>Hello</b>\n  world and more", []any{"strip_html", "normalize_whitespace", step{"op": "truncate", "length": 12, "suffix": "…"}}, "Hello world…"},
		{"<script>x</script>visible", "strip_html", "visible"},
		{"<unclosed", "strip_html", "<unclosed"},
		{" \n\tFirst\nSecond", "first_line", "First"},
		{"\t \n ", "first_line", nil},
		{"First\r\n \n Second ", step{"op": "normalize_lines", "spacing": 2}, "First\n\nSecond"},
		{"\ufeffFirst\u2028\t Second  ", "normalize_whitespace", "First Second"},
		{"😀😃😄😁", step{"op": "truncate", "length": 3, "suffix": "…"}, "😀😃…"},
		{"😀😃😄", step{"op": "truncate", "length": 3}, "😀😃😄"},
		{"😀😃😄", step{"op": "truncate", "length": 2, "suffix": "🌍"}, "😀🌍"},
		{"😀😃😄", step{"op": "truncate", "length": 2, "suffix": ""}, "😀😃"},
		{"abc", step{"op": "truncate", "length": 0}, ""},
		{"abcdef", step{"op": "truncate", "length": 2}, ".."},
		{12, step{"op": "truncate", "length": 8}, 12},
		{false, step{"op": "truncate", "length": 8}, false},
		{"İΣ", "lowercase", "i\u0307ς"},
		{"AbcAbc", []any{"lowercase", step{"op": "replace", "search": "ab", "replacement": "$1"}, step{"op": "append", "value": "!"}}, "$1c$1c!"},
		{"background-image: URL( 'https://example.com/image.jpg' )", "css_url", "https://example.com/image.jpg"},
		{"url( /page  )", "css_url", "/page"},
		{"url()", "css_url", nil},
		{"../article/1", "absolute_url", "https://example.com/article/1"},
		{"", "absolute_url", nil},
		{"invalid", "favicon_url", ""},
		{"../article/1", []any{"absolute_url", "favicon_url"}, "https://favicon.im/example.com?larger=true"},
		{"1704067200", "seconds_to_ms", 1704067200000.0},
		{"1704067200.5", "seconds_to_ms", 1704067200500.0},
		{nil, "seconds_to_ms", nil},
		{math.NaN(), "seconds_to_ms", nil},
		{math.MaxFloat64, "seconds_to_ms", nil},
		{-1, step{"op": "timestamp_precision", "milliseconds": 60000}, -60000.0},
		{1704067212345.0, step{"op": "timestamp_precision", "milliseconds": 60000}, 1704067200000.0},
		{0, step{"op": "timestamp_precision", "milliseconds": 1}, 0.0},
		{Undefined{}, step{"op": "timestamp_precision", "milliseconds": 1}, nil},
		{"1704067200123.45", step{"op": "timestamp_precision", "milliseconds": 1}, 1704067200123.0},
		{"1.2万", "parse_compact_number", 12000.0},
		{"3千", "parse_compact_number", 3000.0},
		{"1\v万", "parse_compact_number", 10000.0},
		{"1.2亿", "parse_compact_number", 120000000.0},
		{"1,234.5K", "parse_compact_number", 1234500.0},
		{" 2.5 M ", "parse_compact_number", 2500000.0},
		{"1,23万", "parse_compact_number", nil},
		{"2.5万看过", "parse_compact_number", nil},
		{"1.005", step{"op": "number_format"}, "1.01"},
		{9.999, step{"op": "number_format"}, "10"},
		{0.123456, step{"op": "number_format", "style": "percent"}, "12.35%"},
		{-0.12345, step{"op": "number_format", "style": "percent"}, "-12.35%"},
		{0.00012, step{"op": "number_format", "style": "percent"}, "0.01%"},
		{0, step{"op": "number_format", "style": "percent"}, "0%"},
		{-1.5, step{"op": "number_format", "maximumFractionDigits": 0}, "-2"},
		{1e-20, step{"op": "number_format", "maximumFractionDigits": 20}, "0.00000000000000000001"},
		{math.Inf(1), step{"op": "number_format"}, nil},
		{"invalid", step{"op": "number_format"}, nil},
		{"2024-01-01T00:00:00Z", "date_to_ms", 1704067200000.0},
		{"2024-01-01T08:00:00+08:00", "date_to_ms", 1704067200000.0},
		{"2024-01-01T08:00:00+0800", "date_to_ms", 1704067200000.0},
		{"2025-02-29", "date_to_ms", nil},
		{"2025-04-31T12:00:00Z", step{"op": "date_to_ms", "timezone": "Asia/Shanghai"}, nil},
		{"2025-02-29", "relative_date_to_ms", nil},
		{"2024-02-29", "date_to_ms", 1709164800000.0},
		{"2024-01-01- 08:00", []any{
			step{"op": "replace", "search": "- ", "replacement": "T"},
			step{"op": "append", "value": "+08:00"},
			"date_to_ms",
		}, 1704067200000.0},
		{"2024-01-01T00:00:00 1704067200", []any{
			step{"op": "regex_extract", "pattern": "^([^ ]+)"},
			step{"op": "date_to_ms", "timezone": "UTC"},
		}, 1704067200000.0},
		{"2024/1/1 08:00:00", step{"op": "date_to_ms", "timezone": "Asia/Shanghai"}, 1704067200000.0},
		{"Jan 1 2024 08:00", step{"op": "date_to_ms", "timezone": "Asia/Shanghai"}, 1704067200000.0},
		{"2024年1月1日 08:00", step{"op": "relative_date_to_ms", "timezone": "Asia/Shanghai"}, 1704067200000.0},
		{"2024年01月01日", step{"op": "date_to_ms", "format": "yyyy年MM月dd日", "timezone": "UTC"}, 1704067200000.0},
		{"2024年02月30日", step{"op": "date_to_ms", "format": "yyyy年MM月dd日"}, nil},
		{"2024-01-01T00:00:00.123Z", step{"op": "date_to_ms", "format": "yyyy-MM-dd'T'HH:mm:ss.SSSXXX"}, 1704067200123.0},
		{"2025-03-09 02:30", step{"op": "date_to_ms", "format": "yyyy-MM-dd HH:mm", "timezone": "America/New_York"}, float64(time.Date(2025, 3, 9, 7, 30, 0, 0, time.UTC).UnixMilli())},
		{"invalid", "date_to_ms", nil},
		{"2025年2月3日", step{"op": "date_to_ms", "format": "yyyy年MM月dd日"}, 1738512000000.0},
		{"2024-01-01T00:00:00Z", "relative_date_to_ms", 1704067200000.0},
		{"invalid", step{"op": "relative_date_to_ms", "timezone": "America/New_York"}, nil},
		{"V2EX › 分享发现", step{"op": "regex_extract", "pattern": "^.*[>›]\\s*(.+)$"}, "分享发现"},
		{"V2EX › 😀", step{"op": "regex_extract", "pattern": "^.*[>›]\\s*(..)$"}, "😀"},
		{"abc", step{"op": "regex_extract", "pattern": "ab", "group": 0}, "ab"},
		{"abc", step{"op": "regex_extract", "pattern": strings.Repeat("()", 98) + "(b)", "group": 99}, "b"},
		{"abc", step{"op": "regex_extract", "pattern": "ab", "group": 3}, ""},
		{"abc", step{"op": "regex_extract", "pattern": "(x)?abc"}, ""},
		{"ab12cd34", step{"op": "regex_replace", "pattern": "([a-z]+)([0-9]+)", "replacement": "$2-$1 "}, "12-ab 34-cd "},
		{"xy", step{"op": "regex_replace", "pattern": "(?<a>x)", "replacement": "$$$&$<a>$2"}, "$xx$2y"},
		{"😀", step{"op": "regex_replace", "pattern": "(.)", "replacement": "$1"}, "😀"},
		{"x😀", step{"op": "regex_replace", "pattern": "(.)", "replacement": "$1"}, "x😀"},
		{"x😀", step{"op": "regex_replace", "pattern": "(.)(.)", "replacement": "$1$2"}, "x😀"},
		{"😀", step{"op": "regex_replace", "pattern": "(.)", "replacement": "$1!"}, "\uFFFD!\uFFFD!"},
		{"^release-1", step{"op": "regex_replace", "pattern": "release-"}, "^1"},
	} {
		transform, err := CompileTransforms(tc.transform)
		if err != nil {
			t.Errorf("%v: %v", tc.transform, err)
			continue
		}
		got, err := transform(t.Context(), tc.input, "https://example.com/news/")
		if err != nil || got != tc.want {
			t.Errorf("%v on %v got %v (%T), %v; want %v (%T)", tc.transform, tc.input, got, got, err, tc.want, tc.want)
		}
	}
}

func TestFieldTransformBounds(t *testing.T) {
	type step = map[string]any
	for _, invalid := range []any{
		"unknown", []any{},
		step{"op": "date_to_ms", "timezone": "Mars/Olympus_Mons"},
		step{"op": "regex_extract", "pattern": "(a+)+$"},
		step{"op": "regex_replace", "pattern": "["},
		step{"op": "timestamp_precision", "milliseconds": 0},
		step{"op": "timestamp_precision", "milliseconds": 1.5},
		step{"op": "number_format", "maximumFractionDigits": 21},
		step{"op": "number_format", "maximumFractionDigits": -1},
		step{"op": "number_format", "style": "currency"},
		step{"op": "normalize_lines", "spacing": 1.5},
		step{"op": "normalize_lines", "spacing": 5},
		step{"op": "truncate", "length": -1},
		step{"op": "replace", "search": "", "replacement": "-"},
	} {
		if _, err := CompileTransforms(invalid); err == nil {
			t.Errorf("Unexpectedly compiled %v", invalid)
		}
	}
	x, err := CompileTransforms(step{"op": "regex_extract", "pattern": "(.*)"})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err = x(ctx, "test", ""); !errors.Is(err, context.Canceled) {
		t.Fatalf("Cancellation lost: %v", err)
	}
	resolve, err := CompileTransforms("absolute_url")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = resolve(t.Context(), "../article", ""); err == nil {
		t.Fatal("Missing request URL accepted")
	}
	steps := make([]any, 16)
	for i := range steps {
		steps[i] = "lowercase"
	}
	if _, err := CompileTransforms(steps); err != nil {
		t.Fatal(err)
	}
	if _, err := CompileTransforms(append(steps, "lowercase")); err == nil {
		t.Fatal("Accepted more than 16 transforms")
	}
	expand, err := CompileTransforms(step{"op": "replace", "search": "x", "replacement": strings.Repeat("y", 4096)})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := expand(t.Context(), strings.Repeat("x", 4097), ""); err == nil || !strings.Contains(err.Error(), "16 MiB") {
		t.Fatalf("Missing output bound: %v", err)
	}
}
