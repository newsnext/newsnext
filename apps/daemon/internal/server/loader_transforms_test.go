package server

import (
	"context"
	"errors"
	"math"
	"strings"
	"testing"
	"time"
)

func TestFieldTransforms(t *testing.T) {
	for _, tc := range []struct{ input, transform, want any }{
		{"<b>Hello</b>\n  world and more", []any{"strip_html", "normalize_whitespace", Object{"op": "truncate", "length": 12, "suffix": "…"}}, "Hello world…"},
		{"<script>x</script>visible", "strip_html", "visible"},
		{"<unclosed", "strip_html", "<unclosed"},
		{" \n\tFirst\nSecond", "first_line", "First"},
		{"\t \n ", "first_line", nil},
		{"First\r\n \n Second ", Object{"op": "normalize_lines", "spacing": 2}, "First\n\nSecond"},
		{"\ufeffFirst\u2028\t Second  ", "normalize_whitespace", "First Second"},
		{"😀😃😄😁", Object{"op": "truncate", "length": 3, "suffix": "…"}, "😀😃…"},
		{"abcdef", Object{"op": "truncate", "length": 2}, ".."},
		{12, Object{"op": "truncate", "length": 8}, 12},
		{"AbcAbc", []any{"lowercase", Object{"op": "replace", "search": "ab", "replacement": "$1"}, Object{"op": "append", "value": "!"}}, "$1c$1c!"},
		{"background-image: URL( 'https://example.com/image.jpg' )", "css_url", "https://example.com/image.jpg"},
		{"url( /page  )", "css_url", "/page"},
		{"url()", "css_url", nil},
		{"../article/1", "absolute_url", "https://example.com/article/1"},
		{"../article/1", []any{"absolute_url", "favicon_url"}, "https://favicon.im/example.com?larger=true"},
		{"1704067200", "seconds_to_ms", 1704067200000.0},
		{"1704067200.5", "seconds_to_ms", 1704067200500.0},
		{nil, "seconds_to_ms", nil},
		{math.NaN(), "seconds_to_ms", nil},
		{-1, Object{"op": "timestamp_precision", "milliseconds": 60000}, -60000.0},
		{"1704067200123.45", Object{"op": "timestamp_precision", "milliseconds": 1}, 1704067200123.0},
		{"1.2万", "parse_compact_number", 12000.0},
		{"3千", "parse_compact_number", 3000.0},
		{"1.2亿", "parse_compact_number", 120000000.0},
		{"1,234.5K", "parse_compact_number", 1234500.0},
		{" 2.5 M ", "parse_compact_number", 2500000.0},
		{"1,23万", "parse_compact_number", nil},
		{"2.5万看过", "parse_compact_number", nil},
		{"1.005", Object{"op": "number_format"}, "1.01"},
		{9.999, Object{"op": "number_format"}, "10"},
		{0.123456, Object{"op": "number_format", "style": "percent"}, "12.35%"},
		{-0.12345, Object{"op": "number_format", "style": "percent"}, "-12.35%"},
		{0.00012, Object{"op": "number_format", "style": "percent"}, "0.01%"},
		{0, Object{"op": "number_format", "style": "percent"}, "0%"},
		{-1.5, Object{"op": "number_format", "maximumFractionDigits": 0}, "-2"},
		{"invalid", Object{"op": "number_format"}, nil},
		{"2024-01-01T00:00:00Z", "date_to_ms", 1704067200000.0},
		{"2024-01-01T08:00:00+08:00", "date_to_ms", 1704067200000.0},
		{"2024-01-01T08:00:00+0800", "date_to_ms", 1704067200000.0},
		{"2024-01-01- 08:00", []any{
			Object{"op": "replace", "search": "- ", "replacement": "T"},
			Object{"op": "append", "value": "+08:00"},
			"date_to_ms",
		}, 1704067200000.0},
		{"2024-01-01T00:00:00 1704067200", []any{
			Object{"op": "regex_extract", "pattern": "^([^ ]+)"},
			Object{"op": "date_to_ms", "timezone": "UTC"},
		}, 1704067200000.0},
		{"2024/1/1 08:00:00", Object{"op": "date_to_ms", "timezone": "Asia/Shanghai"}, 1704067200000.0},
		{"2024年01月01日", Object{"op": "date_to_ms", "format": "yyyy年MM月dd日", "timezone": "UTC"}, 1704067200000.0},
		{"2024年02月30日", Object{"op": "date_to_ms", "format": "yyyy年MM月dd日"}, nil},
		{"2024-01-01T00:00:00.123Z", Object{"op": "date_to_ms", "format": "yyyy-MM-dd'T'HH:mm:ss.SSSXXX"}, 1704067200123.0},
		{"2025-03-09 02:30", Object{"op": "date_to_ms", "format": "yyyy-MM-dd HH:mm", "timezone": "America/New_York"}, float64(time.Date(2025, 3, 9, 7, 30, 0, 0, time.UTC).UnixMilli())},
		{"invalid", "date_to_ms", nil},
		{"V2EX › 分享发现", Object{"op": "regex_extract", "pattern": "^.*[>›]\\s*(.+)$"}, "分享发现"},
		{"V2EX › 😀", Object{"op": "regex_extract", "pattern": "^.*[>›]\\s*(..)$"}, "😀"},
		{"abc", Object{"op": "regex_extract", "pattern": "ab", "group": 0}, "ab"},
		{"abc", Object{"op": "regex_extract", "pattern": "ab", "group": 3}, ""},
		{"abc", Object{"op": "regex_extract", "pattern": "(x)?abc"}, ""},
		{"ab12cd34", Object{"op": "regex_replace", "pattern": "([a-z]+)([0-9]+)", "replacement": "$2-$1 "}, "12-ab 34-cd "},
		{"xy", Object{"op": "regex_replace", "pattern": "(?<a>x)", "replacement": "$$$&$<a>$2"}, "$xx$2y"},
		{"^release-1", Object{"op": "regex_replace", "pattern": "release-"}, "^1"},
	} {
		transform, err := compileFieldTransforms(tc.transform)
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
	for _, invalid := range []any{"unknown", []any{}, Object{"op": "date_to_ms", "timezone": "Mars/Olympus_Mons"}, Object{"op": "regex_extract", "pattern": "(a+)+$"}, Object{"op": "regex_replace", "pattern": "["}, Object{"op": "timestamp_precision", "milliseconds": 0}} {
		if _, err := compileFieldTransforms(invalid); err == nil {
			t.Errorf("Unexpectedly compiled %v", invalid)
		}
	}
	x, err := compileFieldTransforms(Object{"op": "regex_extract", "pattern": "(.*)"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = x(t.Context(), strings.Repeat("😀", 10001), ""); err == nil || !strings.Contains(err.Error(), "cannot exceed") {
		t.Fatalf("Missing input bound: %v", err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err = x(ctx, "test", ""); !errors.Is(err, context.Canceled) {
		t.Fatalf("Cancellation lost: %v", err)
	}
	resolve, err := compileFieldTransforms("absolute_url")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = resolve(t.Context(), "../article", ""); err == nil {
		t.Fatal("Missing request URL accepted")
	}
}

func TestFieldRelativeDates(t *testing.T) {
	base := time.Date(2025, 8, 31, 12, 0, 0, 0, time.UTC)
	for _, tc := range []struct{ input, zone, expected string }{
		{"刚刚", "UTC", "2025-08-31T12:00:00Z"},
		{"半小时前", "UTC", "2025-08-31T11:30:00Z"},
		{"几分钟前", "UTC", "2025-08-31T11:57:00Z"},
		{"1年1个月前", "UTC", "2024-07-31T12:00:00Z"},
		{"1个月后", "UTC", "2025-09-30T12:00:00Z"},
		{"1d 1h 1m 1s ago", "UTC", "2025-08-30T10:58:59Z"},
		{"last week", "UTC", "2025-08-24T12:00:00Z"},
		{"in an hour", "UTC", "2025-08-31T13:00:00Z"},
		{"5m", "UTC", "2025-08-31T11:55:00Z"},
		{"Today at 08:00", "Asia/Shanghai", "2025-08-31T00:00:00Z"},
		{"Yesterday at 8:00 pm", "UTC", "2025-08-30T20:00:00Z"},
		{"星期六 8:00", "America/New_York", "2025-08-30T12:00:00Z"},
		{"昨日20时0分0秒", "UTC", "2025-08-30T20:00:00Z"},
		{"前天 20:00", "UTC", "2025-08-29T20:00:00Z"},
		{"08-31 16:30", "Asia/Shanghai", "2025-08-31T08:30:00Z"},
		{"2025-08-31T08:00:00+08:00", "UTC", "2025-08-31T00:00:00Z"},
	} {
		loc, err := time.LoadLocation(tc.zone)
		if err != nil {
			t.Fatal(err)
		}
		want, err := time.Parse(time.RFC3339, tc.expected)
		if err != nil {
			t.Fatal(err)
		}
		if got := relativeFieldDate(tc.input, base.In(loc)); got != float64(want.UnixMilli()) {
			t.Errorf("relative date %q got %v, want %v", tc.input, got, want.UnixMilli())
		}
	}
}
