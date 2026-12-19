package dateparse

import (
	"strings"
	"testing"
	"time"
)

func instant(t *testing.T, value string) time.Time {
	t.Helper()
	parsed, err := time.Parse(time.RFC3339, value)
	if err != nil {
		t.Fatal(err)
	}
	return parsed
}

func checkRelative(t *testing.T, input string, base, want time.Time) {
	t.Helper()
	got, ok := Relative(input, base)
	if !ok || got != want.UnixMilli() {
		t.Errorf("Relative(%q, %v) = %v, %t, want %v", input, base, time.UnixMilli(got).UTC(), ok, want.UTC())
	}
}

func TestRelativeDurations(t *testing.T) {
	base := instant(t, "2025-08-31T12:00:00.123Z")
	const day = 24 * time.Hour
	for _, tc := range []struct {
		delta  time.Duration
		inputs []string
	}{
		{0, []string{"just now", "now", "刚才", "刚刚", "现在"}},
		{-10 * time.Second, []string{"10秒前"}},
		{-time.Minute, []string{"a minute ago"}},
		{-3 * time.Minute, []string{"几分钟前"}},
		{-5 * time.Minute, []string{"5m"}},
		{-10 * time.Minute, []string{"10分钟前", "10分鐘前", "10 minutes ago", "10 mins ago"}},
		{10 * time.Minute, []string{"10分钟后", "in 10 minutes"}},
		{-30 * time.Minute, []string{"半小时前"}},
		{time.Hour, []string{"in an hour"}},
		{-time.Hour - 30*time.Minute, []string{"1小时30分钟", "1h 30m"}},
		{-2 * time.Hour, []string{"2h", "2小时", "2小時", "2 hrs", "2 hours"}},
		{2 * time.Hour, []string{"2小时后", "in 2 hours"}},
		{-10 * time.Hour, []string{"10小时前", "10个小时前"}},
		{-3 * day, []string{"3d", "3天"}},
		{-10 * day, []string{"10天前"}},
		{-14 * day, []string{"2w"}},
		{-70 * day, []string{"10周前", "10星期前", "10个星期前"}},
		{-day - time.Hour, []string{"1天1小时前"}},
		{-time.Hour - time.Minute - time.Second, []string{"1小时1分钟1秒钟前"}},
		{-day - time.Hour - time.Minute - time.Second, []string{"1d 1h 1m 1s ago"}},
		{time.Hour + time.Minute + time.Second, []string{"1小时1分钟1秒钟后"}},
	} {
		for _, input := range tc.inputs {
			checkRelative(t, input, base, base.Add(tc.delta))
		}
	}
}

func TestRelativeCalendar(t *testing.T) {
	// Sunday at month end exercises both weekday selection and month clamping.
	base := instant(t, "2025-08-31T12:00:00Z")
	for _, tc := range []struct {
		want   string
		inputs []string
	}{
		{"2025-08-24T12:00:00Z", []string{"last week", "上周"}},
		{"2025-09-07T12:00:00Z", []string{"next week", "下个星期"}},
		{"2025-07-31T12:00:00Z", []string{"1月前", "1个月前", "1mo", "last month", "上个月"}},
		{"2025-09-30T12:00:00Z", []string{"1个月后", "next month", "下个月"}},
		{"2024-08-31T12:00:00Z", []string{"1年前", "1y", "last year", "去年"}},
		{"2026-08-31T12:00:00Z", []string{"next year", "明年"}},
		{"2024-07-31T12:00:00Z", []string{"1年1个月前"}},
		{"2025-08-31T00:00:00Z", []string{"今天"}},
		{"2025-08-31T08:00:00Z", []string{"Today 08:00", "Today at 08:00", "今天 08:00", "今天在08:00", "今天8点0分", "星期天 8:00"}},
		{"2025-08-31T20:00:00Z", []string{"Today, 8:00 pm"}},
		{"2025-08-30T20:00:00Z", []string{"昨日20时0分0秒", "Yesterday at 8:00 pm", "Yday 20:00:00"}},
		{"2025-08-29T20:00:00Z", []string{"前天 20:00", "the day before yesterday 20:00"}},
		{"2025-09-01T20:00:00Z", []string{"明天 20:00", "Tomorrow 20:00"}},
		{"2025-09-02T20:00:00Z", []string{"后天 20:00", "The day after tomorrow 20:00"}},
		{"2025-08-25T08:00:00Z", []string{"星期一 8:00"}},
		{"2025-08-26T08:00:00Z", []string{"周二 8:00"}},
		{"2025-08-27T08:00:00Z", []string{"星期三 8:00"}},
		{"2025-08-28T08:00:00Z", []string{"星期四 8:00"}},
		{"2025-08-29T08:00:00Z", []string{"星期五 8:00"}},
		{"2025-08-30T08:00:00Z", []string{"星期六 8:00"}},
	} {
		want := instant(t, tc.want)
		for _, input := range tc.inputs {
			checkRelative(t, input, base, want)
		}
	}
	for _, input := range []string{
		"", "RSSHub", "Today 24:00", "Today 8:60", "Today 13:00 pm", "今天25点", "昨日8时60分",
		"Today at", "Today 3 days", "TDA 08:00", "yda", "yesterda", "toda", "1ms",
	} {
		if got, ok := Relative(input, base); ok {
			t.Errorf("Relative accepted invalid input %q as %d", input, got)
		}
	}
}

func TestRelativeReferenceLocation(t *testing.T) {
	for _, tc := range []struct {
		zone, base, input, want string
	}{
		{"UTC", "2025-08-31T12:00:00Z", "Today 08:00", "2025-08-31T08:00:00Z"},
		{"Asia/Shanghai", "2025-08-31T12:00:00Z", "Today 08:00", "2025-08-31T00:00:00Z"},
		{"Asia/Shanghai", "2025-08-31T12:00:00Z", "Today at 08:00", "2025-08-31T00:00:00Z"},
		{"Asia/Shanghai", "2025-08-31T12:00:00Z", "08-31 16:30", "2025-08-31T08:30:00Z"},
		{"Asia/Shanghai", "2025-08-31T12:00:00Z", "2025-08-31", "2025-08-30T16:00:00Z"},
		{"Asia/Shanghai", "2025-08-31T12:00:00Z", "2025-08-31 16:30", "2025-08-31T08:30:00Z"},
		{"America/New_York", "2025-08-31T12:00:00Z", "2025-08-31T16:30", "2025-08-31T20:30:00Z"},
		{"Asia/Shanghai", "2025-08-31T12:00:00Z", "2025年8月31日", "2025-08-30T16:00:00Z"},
		{"Asia/Shanghai", "2025-08-31T12:00:00Z", "2025年8月", "2025-07-31T16:00:00Z"},
		{"Asia/Shanghai", "2025-08-31T12:00:00Z", "2025年", "2024-12-31T16:00:00Z"},
		{"Asia/Shanghai", "2025-08-31T12:00:00Z", "8月31日", "2025-08-30T16:00:00Z"},
		{"Asia/Shanghai", "2025-08-31T12:00:00Z", "2025年8月31日 16:30", "2025-08-31T08:30:00Z"},
		{"America/New_York", "2025-08-31T12:00:00Z", "Today 08:00", "2025-08-31T12:00:00Z"},
		{"Asia/Shanghai", "2025-08-31T12:00:00Z", "星期六 08:00", "2025-08-30T00:00:00Z"},
		{"America/New_York", "2025-08-31T12:00:00Z", "星期六 08:00", "2025-08-30T12:00:00Z"},
		{"Asia/Shanghai", "2025-08-31T23:00:00Z", "Today 08:00", "2025-09-01T00:00:00Z"},
		{"America/New_York", "2025-08-31T12:00:00Z", "2025-08-31T08:00:00+08:00", "2025-08-31T00:00:00Z"},
		{"America/New_York", "2025-03-08T07:30:00Z", "1天后", "2025-03-09T07:30:00Z"},
		{"America/New_York", "2025-03-09T12:00:00Z", "Today 02:30", "2025-03-09T07:30:00Z"},
		{"America/New_York", "2025-11-02T12:00:00Z", "Today 01:30", "2025-11-02T05:30:00Z"},
	} {
		location, err := Location(tc.zone)
		if err != nil {
			t.Fatal(err)
		}
		checkRelative(t, tc.input, instant(t, tc.base).In(location), instant(t, tc.want))
	}
}

func TestCompileWallTimes(t *testing.T) {
	for _, tc := range []struct {
		format, zone, input, want string
	}{
		{"", "Asia/Shanghai", "2024/10/3 12:26:16", "2024-10-03T04:26:16Z"},
		{"", "Asia/Shanghai", "Aug 31 2025 12:30", "2025-08-31T04:30:00Z"},
		{"", "Asia/Shanghai", "2025-8-3 8:05:00", "2025-08-03T00:05:00Z"},
		{"", "Asia/Shanghai", "11/23/2025 09:00", "2025-11-23T01:00:00Z"},
		{"", "America/New_York", "2025-08-31 12:00:00+08:00", "2025-08-31T04:00:00Z"},
		{"", "Asia/Shanghai", "Aug 31 2025 12:30 UTC", "2025-08-31T12:30:00Z"},
		{"", "Asia/Shanghai", "2025-8-3 8:05:00+00:00", "2025-08-03T08:05:00Z"},
		{"", "America/New_York", "Mar 9 2025 02:30", "2025-03-09T07:30:00Z"},
		{"", "America/New_York", "Nov 2 2025 01:30", "2025-11-02T05:30:00Z"},
		{"yyyy-MM-dd HH:mm:ss", "Asia/Shanghai", "2025-04-06 1:2:3", "2025-04-05T17:02:03Z"},
		{"yyyy-MM-dd h:mm a", "Asia/Shanghai", "2025-04-06 1:02 pm", "2025-04-06T05:02:00Z"},
		{"yyyy-MM-dd'T'HH:mm:ssX", "UTC", "2025-01-01T00:00:00+0830", "2024-12-31T15:30:00Z"},
		{"yyyy-MM-dd HH:mm:ss.SSS", "UTC", "2025-01-01 12:00:00.1", "2025-01-01T12:00:00.001Z"},
		{"y-M-d", "UTC", "9-1-4", "0009-01-04T00:00:00Z"},
		{"d MMM y", "UTC", "4 Jan 123", "0123-01-04T00:00:00Z"},
		{"yyyyMMdd", "UTC", "20250203", "2025-02-03T00:00:00Z"},
		{"yyyy年MM月dd日", "Asia/Shanghai", "2024年02月29日", "2024-02-28T16:00:00Z"},
		{"yyyy-MM-dd'X'HH:mm", "Asia/Shanghai", "2025-08-31X08:00", "2025-08-31T00:00:00Z"},
		{"yyyy-MM-dd'T'HH:mm:ss.SSSXXX", "America/New_York", "2025-08-31T08:00:00.123+08:00", "2025-08-31T00:00:00.123Z"},
		// Shift skipped wall times forward and prefer the earlier repeated time.
		{"yyyy-MM-dd HH:mm", "America/New_York", "2025-03-09 02:30", "2025-03-09T07:30:00Z"},
		{"yyyy-MM-dd HH:mm", "America/New_York", "2025-03-09 03:30", "2025-03-09T07:30:00Z"},
		{"yyyy-MM-dd HH:mm", "America/New_York", "2025-11-02 01:30", "2025-11-02T05:30:00Z"},
		{"yyyy-MM-dd HH:mm", "America/New_York", "2025-11-02 02:30", "2025-11-02T07:30:00Z"},
	} {
		parse, err := Compile(tc.format, tc.zone)
		if err != nil {
			t.Fatal(err)
		}
		got, ok := parse(tc.input)
		if !ok || got != instant(t, tc.want).UnixMilli() {
			t.Errorf("Parsing %q in %s = %v, %t, want %s", tc.input, tc.zone, time.UnixMilli(got).UTC(), ok, tc.want)
		}
	}
}

func TestMonthDayInTimeline(t *testing.T) {
	shanghai, err := Location("Asia/Shanghai")
	if err != nil {
		t.Fatal(err)
	}
	// Just past New Year in Shanghai, still December in UTC.
	base := instant(t, "2025-12-31T16:05:00Z").In(shanghai)
	for _, input := range []string{"12-31 23:59", "12/31 23:59", "12月31日 23:59", "昨天 23:59", " 12-31 23:59 "} {
		checkRelative(t, input, base, instant(t, "2025-12-31T15:59:00Z"))
	}
	for _, input := range []string{"01-01 09:00", "1月1日 09:00", "今天 09:00"} {
		checkRelative(t, input, base, instant(t, "2026-01-01T01:00:00Z"))
	}
	checkRelative(t, "2026年12月31日", base, instant(t, "2026-12-30T16:00:00Z"))
	checkRelative(t, "12-31", base.UTC(), instant(t, "2025-12-31T00:00:00Z"))
	for _, input := range []string{"02-29", "2月29日", "2024年2月29日"} {
		checkRelative(t, input, instant(t, "2025-01-02T00:00:00Z"), instant(t, "2024-02-29T00:00:00Z"))
	}
	if _, ok := Relative("02-29", base); ok {
		t.Fatal("February 29 was invalid in the inferred year")
	}
}

func TestPlainDateFormats(t *testing.T) {
	parse, err := Compile("", "")
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ input, want string }{
		{"2025-01-02T03:04:05.987654Z", "2025-01-02T03:04:05.987Z"},
		{"2025-01-02T03:04+08:00", "2025-01-01T19:04:00Z"},
		{"2025-08-01Z", "2025-08-01T00:00:00Z"},
		{" 2025-08-01 ", "2025-08-01T00:00:00Z"},
		{"2025-08-31 12:30:01 CST", "2025-08-31T18:30:01Z"},
		{"August 31, 2025 1:02 PM PDT", "2025-08-31T20:02:00Z"},
		{"Tue Apr 30 09:28:59 +0000 2024", "2024-04-30T09:28:59Z"},
		{"Wed May 08 09:28:59 +0800 2024", "2024-05-08T01:28:59Z"},
		{"Tue, 30 Apr 2024 09:28:59 GMT", "2024-04-30T09:28:59Z"},
		{"28 Feb 29 00:00:00 GMT", "2029-02-28T00:00:00Z"},
	} {
		if got, ok := parse(tc.input); !ok || got != instant(t, tc.want).UnixMilli() {
			t.Errorf("Parse(%q) = %v, %t, want %s", tc.input, time.UnixMilli(got).UTC(), ok, tc.want)
		}
	}
	want := time.Date(2025, 2, 28, 0, 0, 0, 0, time.Local)
	if ms, ok := parse("2025-02-28 (Feb 30)"); !ok || ms != want.UnixMilli() {
		t.Errorf("Expected a local date ignoring comments, got %v, %t", time.UnixMilli(ms), ok)
	}
	for _, input := range []string{"02-29-2024", "2/29/2024", "2024-02-29T00:00:00", "2024年2月29日"} {
		if ms, ok := parse(input); !ok || ms != time.Date(2024, 2, 29, 0, 0, 0, 0, time.Local).UnixMilli() {
			t.Errorf("Expected February 29 at local midnight for %q, got %v, %t", input, time.UnixMilli(ms), ok)
		}
	}
	for _, input := range []string{"2025-02-28T12:34:56+24:00", "2025-02-28T12:34:56+08:60", "2025-02-28T1:02:03Z", "2025-02-28T12:34:56+08"} {
		if _, ok := parse(input); ok {
			t.Errorf("Accepted invalid timestamp %q", input)
		}
	}
}

func TestCalendarReferenceAtParseTime(t *testing.T) {
	location, err := Location("Asia/Shanghai")
	if err != nil {
		t.Fatal(err)
	}
	beforeMidnight := instant(t, "2026-04-30T15:59:59Z")
	now := beforeMidnight
	clock := func() time.Time { return now }
	for _, tc := range []struct{ format, input, before, after string }{
		{"HH:mm", "08:15", "2026-04-30T00:15:00Z", "2026-05-01T00:15:00Z"},
		{"h:mm a", "8:05 pm", "2026-04-30T12:05:00Z", "2026-05-01T12:05:00Z"},
		{"dd HH:mm", "03 10:00", "2026-04-03T02:00:00Z", "2026-05-03T02:00:00Z"},
		{"MM-dd", "12-31", "2026-12-30T16:00:00Z", "2026-12-30T16:00:00Z"},
		{"yy-MM-dd", "75-01-02", "2075-01-01T16:00:00Z", "2075-01-01T16:00:00Z"},
		{"yy-MM-dd", "76-01-02", "1976-01-01T16:00:00Z", "1976-01-01T16:00:00Z"},
	} {
		layout, err := compileLayout(tc.format)
		if err != nil {
			t.Fatal(err)
		}
		for i, want := range []string{tc.before, tc.after} {
			now = beforeMidnight.Add(time.Duration(i) * time.Second)
			if ms, ok := layout.parse(tc.input, location, clock); !ok || ms != instant(t, want).UnixMilli() {
				t.Errorf("%q at %v = %v, %t, want %s", tc.input, now, time.UnixMilli(ms).UTC(), ok, want)
			}
		}
	}
}

func TestCalendarLabelsAreNotDurations(t *testing.T) {
	base := instant(t, "2025-08-31T12:00:00Z")
	for _, label := range []string{"2024年2月30日", "2025年2月30日", "2月29日", "2025年13月1日"} {
		if _, ok := Relative(label, base); ok {
			t.Errorf("Accepted invalid calendar label %q", label)
		}
	}
	checkRelative(t, "1年1个月前", base, instant(t, "2024-07-31T12:00:00Z"))
}

func TestFeedTimestamps(t *testing.T) {
	want := instant(t, "2025-02-03T08:30:00Z").UnixMilli()
	for _, input := range []string{
		"Mon, 03 Feb 2025 08:30:00 +0000", "Mon, 3 Feb 2025 08:30:00 GMT",
		"03 Feb 25 08:30 +0000", "3 Feb 25 03:30 EST (local time)",
	} {
		if ms := Timestamp(input); ms == nil || *ms != want {
			t.Errorf("Expected %q to resolve to %d", input, want)
		}
	}
}

func TestCalendarDayOverflow(t *testing.T) {
	base := instant(t, "2025-08-31T12:00:00Z")
	for _, zone := range []string{"", "UTC", "Asia/Shanghai", "America/New_York"} {
		parse, err := Compile("", zone)
		if err != nil {
			t.Fatal(err)
		}
		location, err := time.LoadLocation(zone)
		if err != nil {
			t.Fatal(err)
		}
		for _, input := range []string{
			"2025-02-29", "2025-02-29T08:00:00Z", "2025-02-29T23:30:00-05:00",
			"2024-02-30", "1900-02-29", "2025-04-31", "2025-06-31T24:00Z",
			"2025/02/29", "02/29/2025", "Feb 29 2025", "2025年2月29日",
		} {
			if ms, ok := parse(input); ok {
				t.Errorf("Parsed %q in %q as %v", input, zone, time.UnixMilli(ms).UTC())
			}
			if _, ok := Relative(input, base.In(location)); ok {
				t.Errorf("Relative accepted %q in %q", input, zone)
			}
		}
		for _, input := range []string{"2024-02-29", "2000-02-29", "2025-04-30", "2025-01-31", "2025-02-28T24:00Z"} {
			if _, ok := parse(input); !ok {
				t.Errorf("Rejected %q in %q", input, zone)
			}
		}
	}
	if _, ok := Relative("02-29", base); ok {
		t.Error("Accepted February 29 in a non-leap reference year")
	}
	checkRelative(t, "02-29", base.AddDate(-1, 0, 0), instant(t, "2024-02-29T00:00:00Z"))
}

func TestFormattedDateIsStrict(t *testing.T) {
	for _, tc := range []struct{ format, input string }{
		{"yyyy-MM-dd", "Aug 31 2025"},
		{"yyyy-MM-dd HH:mm:ss", "2025-01-01 12:00:00.123"},
		{"yyyy-MM-dd HH:mm:ss", "2025-01-01 12:00:00.000"},
		{"yyyy-MM-dd HH:mm:ss.SSS", "2025-01-01 12:00:00,123"},
		{"yyyy-MM-dd", "2025-02-29"},
		{"yyyy-MM-dd HH:mm", "2025-04-10 25:30"},
	} {
		parse, err := Compile(tc.format, "UTC")
		if err != nil {
			t.Fatal(err)
		}
		if _, ok := parse(tc.input); ok {
			t.Errorf("Accepted %q with format %q", tc.input, tc.format)
		}
	}
}

func TestUnpaddedCalendarFields(t *testing.T) {
	parse, err := Compile("yyyy年MM月dd日", "Asia/Shanghai")
	if err != nil {
		t.Fatal(err)
	}
	if got, ok := parse("2025年2月3日"); !ok || got != instant(t, "2025-02-02T16:00:00Z").UnixMilli() {
		t.Errorf("Unpadded month and day parsed as %v, %t", time.UnixMilli(got).UTC(), ok)
	}
	if _, ok := parse("2025年2月30日"); ok {
		t.Error("Accepted February 30")
	}
	compact, err := Compile("yyyyMMdd", "UTC")
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := compact("2025023"); ok {
		t.Error("Accepted ambiguous compact date")
	}
}

func TestInvalidLocation(t *testing.T) {
	const zone = "Mars/Olympus_Mons"
	if _, err := Location(zone); err == nil || !strings.Contains(err.Error(), zone) {
		t.Errorf("Expected an error identifying the invalid timezone, got %v", err)
	}
	if _, err := Compile("", zone); err == nil || !strings.Contains(err.Error(), zone) {
		t.Errorf("Expected Compile to reject %q, got %v", zone, err)
	}
}
