package dateparse

import (
	"strconv"
	"strings"
	"time"

	"github.com/MoeForge/moego/regexp"
)

var isoDate = regexp.MustCompile(`^([+-][0-9]{6}|[0-9]{4})(?:-([0-9]{2})(?:-([0-9]{2}))?)?(?:[Tt]([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:\.([0-9]+))?)?(?:([Zz])|([+-])([0-9]{2}):?([0-9]{2}))?)?$`)

func isoTimestamp(source string, location *time.Location) (*int64, bool) {
	parts := isoDate.FindStringSubmatch(source)
	if parts == nil {
		return nil, false
	}
	value := func(index, fallback int) int {
		if parts[index] == "" {
			return fallback
		}
		result, _ := strconv.Atoi(parts[index])
		return result
	}
	year, month, day := value(1, 0), value(2, 1), value(3, 1)
	hour, minute, second := value(4, 0), value(5, 0), value(6, 0)
	fraction := parts[7]
	if len(fraction) < 3 {
		fraction += "000"
	}
	millisecond, _ := strconv.Atoi(fraction[:3])
	if parts[1] == "-000000" || month < 1 || month > 12 || day < 1 || day > 31 || hour > 24 || minute > 59 || second > 59 || (parts[4] != "" && parts[3] == "") || (hour == 24 && (minute != 0 || second != 0 || strings.Trim(parts[7], "0") != "")) {
		return nil, true
	}
	// Validate the calendar date before applying offsets or a legal 24:00.
	// time.Date alone would carry February 29 into March in a common year.
	if day > 28 && day > time.Date(year, time.Month(month)+1, 0, 0, 0, 0, 0, time.UTC).Day() {
		return nil, true
	}
	date := time.Date(year, time.Month(month), day, hour, minute, second, millisecond*int(time.Millisecond), time.UTC)
	if parts[9] != "" {
		hours, minutes := value(10, 0), value(11, 0)
		if hours > 23 || minutes > 59 {
			return nil, true
		}
		offset := (hours*60 + minutes) * 60
		if parts[9] == "-" {
			offset = -offset
		}
		date = date.Add(-time.Duration(offset) * time.Second)
	} else if parts[8] == "" && (parts[4] != "" || location != nil) {
		// Unconfigured ISO dates use UTC. A clock without a zone is local.
		date = resolveWallTime(date, location)
	}
	ms := date.UnixMilli()
	if ms < -8640000000000000 || ms > 8640000000000000 {
		return nil, true
	}
	return &ms, true
}

// Timestamp parses the ISO and legacy timestamps found in feeds.
func Timestamp(source string) *int64 {
	if source == "" {
		return nil
	}
	if timestamp, matched := isoTimestamp(source, nil); matched {
		return timestamp
	}
	return feedTimestamp(normalizeFeedDate(source), time.Local)
}

// Use the RFC offsets even if the host's local timezone uses the same
// abbreviation for another offset (for example CST in Shanghai).
var rfcOffsets = map[string]string{
	"UT": "+0000", "UTC": "+0000", "GMT": "+0000",
	"EST": "-0500", "EDT": "-0400", "CST": "-0600", "CDT": "-0500",
	"MST": "-0700", "MDT": "-0600", "PST": "-0800", "PDT": "-0700",
}

func normalizeFeedDate(source string) string {
	if strings.Contains(source, "(") {
		var date strings.Builder
		depth := 0
		for _, character := range source {
			if character == '(' {
				depth++
			} else if character == ')' && depth > 0 {
				depth--
			} else if depth == 0 {
				date.WriteRune(character)
			}
		}
		source = date.String()
	}
	source = strings.Join(strings.FieldsFunc(source, whitespace), " ")
	if space := strings.LastIndexByte(source, ' '); space >= 0 {
		if offset, known := rfcOffsets[strings.ToUpper(source[space+1:])]; known {
			source = source[:space+1] + offset
		}
	}
	return source
}

func feedTimestamp(source string, location *time.Location) *int64 {
	if len(source) > 4 && (source[4] == '/' || source[4] == '-') {
		for _, layout := range []string{time.DateTime, time.DateOnly, "2006/1/2", "2006/1/2 15:04", "2006/1/2 15:04:05"} {
			if value, err := time.Parse(layout, source); err == nil {
				ms := resolveWallTime(value, location).UnixMilli()
				return &ms
			}
		}
		return nil
	}
	if !strings.Contains(source, ":") {
		return nil
	}
	// The day token 2 accepts both padded and unpadded RFC dates.
	for _, layout := range []string{
		"Mon, 2 Jan 2006 15:04:05 -0700", "2 Jan 2006 15:04:05 -0700",
		"2 Jan 06 15:04 -0700", "Mon, 2 Jan 2006 15:04 -0700", time.RubyDate,
		"Mon, 2 Jan 06 15:04:05 -0700", "2 Jan 06 15:04:05 -0700",
		"Mon Jan 2 2006 15:04:05 GMT-0700", "Mon, 2 Jan 2006 15:04:05 GMT-0700",
	} {
		if value, err := time.Parse(layout, source); err == nil {
			if !strings.Contains(layout, "2006") && value.Year() >= 2050 {
				value = value.AddDate(-100, 0, 0)
			}
			ms := value.UnixMilli()
			return &ms
		}
	}
	if value, err := time.Parse(time.ANSIC, source); err == nil {
		ms := resolveWallTime(value, location).UnixMilli()
		return &ms
	}
	return nil
}
