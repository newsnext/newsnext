// Package dateparse shares date parsing across native Feed loaders and Source scripts.
package dateparse

import (
	"fmt"
	"strings"
	"time"
	_ "time/tzdata"
	"unicode"

	"github.com/MoeForge/moego/regexp"
	flexdate "github.com/itlightning/dateparse"
)

func whitespace(r rune) bool {
	// ECMAScript whitespace includes the BOM and excludes NEXT LINE.
	return r == '\ufeff' || r != '\u0085' && unicode.IsSpace(r)
}

func Location(zone string) (*time.Location, error) {
	location, err := time.LoadLocation(zone)
	if err != nil || zone == "" || zone == "Local" {
		return nil, fmt.Errorf("Invalid IANA timezone: %s", zone)
	}
	return location, nil
}

// Compile resolves the timezone and calendar layout once per transform.
func Compile(format, zone string) (func(string) (int64, bool), error) {
	if zone == "" && format == "" {
		return Parse, nil
	}
	if zone == "" {
		zone = "Asia/Shanghai"
	}
	location, err := Location(zone)
	if err != nil {
		return nil, err
	}
	if format == "" {
		return func(s string) (int64, bool) { return absolute(s, location) }, nil
	}
	layout, err := compileLayout(format)
	if err != nil {
		return nil, err
	}
	return func(input string) (int64, bool) {
		return layout.parse(input, location, time.Now)
	}, nil
}

// Parse handles dates without a declared layout or timezone.
func Parse(input string) (int64, bool) {
	return absolute(input, nil)
}

var monthFirst = regexp.MustCompile(`^[0-9]{1,2}-[0-9]{1,2}-(?:[0-9]{4}|[0-9]{2})(?:$|[ T])`)

func absolute(s string, location *time.Location) (int64, bool) {
	s = strings.TrimFunc(s, whitespace)
	if s == "" {
		return 0, false
	}
	// Avoid guessing layouts on the hot paths used by Source callbacks.
	if len(s) >= 20 {
		switch {
		case s[10] == 'T' && s[13] == ':' && s[len(s)-1] == 'Z' && !strings.Contains(s, ","):
			if date, err := time.Parse(time.RFC3339Nano, s); err == nil {
				return date.UnixMilli(), true
			}
		case s[3] == ' ' && s[7] == ' ':
			if date, err := time.Parse("Mon Jan _2 15:04:05 -0700 2006", s); err == nil {
				return date.UnixMilli(), true
			}
		case s[3] == ',' && strings.HasSuffix(s, " GMT"):
			if date, err := time.Parse("Mon, 2 Jan 2006 15:04:05 GMT", s); err == nil {
				return date.UnixMilli(), true
			}
		}
	}
	calendar := len(s) >= 10 && s[4] == '-' && s[7] == '-'
	if calendar && (len(s) == 10 || len(s) == 11 && s[10] == 'Z') {
		date, err := time.Parse(time.DateOnly, s[:10])
		if err != nil {
			return 0, false
		}
		if len(s) == 10 && location != nil {
			date = resolveWallTime(date, location)
		}
		return date.UnixMilli(), true
	}
	if calendar && len(s) > 10 && s[10] == ' ' {
		layout := time.DateTime
		if len(s) == 16 {
			layout = "2006-01-02 15:04"
		}
		if date, err := time.Parse(layout, s); err == nil {
			return resolveWallTime(date, location).UnixMilli(), true
		}
	}
	// A rejected ISO date must not be reinterpreted by the loose parser.
	if ms, matched := isoTimestamp(s, location); matched {
		if ms == nil {
			return 0, false
		}
		return *ms, true
	}
	if calendar && len(s) > 10 && (s[10] == 'T' || s[10] == 't') {
		return 0, false
	}
	if !strings.ContainsAny(s, "0123456789") || strings.Trim(s, "0123456789") == "" {
		return 0, false
	}
	return parseSiteDate(s, location)
}

func parseSiteDate(s string, location *time.Location) (int64, bool) {
	s = normalizeFeedDate(s)
	// Month-first numeric dates follow the same order with '-' and '/'.
	if monthFirst.MatchString(s) {
		s = strings.Replace(s, "-", "/", 2)
	}
	if ms := feedTimestamp(s, location); ms != nil {
		return *ms, true
	}
	// Midnight at the end of a day is the start of the next calendar day.
	endOfDay := strings.HasSuffix(s, " 24:00") || strings.HasSuffix(s, " 24:00:00")
	if endOfDay {
		s = s[:strings.LastIndexByte(s, ' ')] + " 00:00"
	}
	// ParseAny keeps unzoned wall fields in UTC. Parsing in the target zone
	// directly would lose the requested hour during a spring DST gap.
	date, err := flexdate.ParseAny(s, flexdate.SimpleErrorMessages(true))
	if err != nil || date.Year() == 0 {
		return 0, false
	}
	if endOfDay {
		date = date.AddDate(0, 0, 1)
	}
	if date.Location() == time.UTC && !strings.HasSuffix(s, "Z") {
		date = resolveWallTime(date, location)
	}
	return date.UnixMilli(), true
}

// Use the pre-transition offset for a skipped or repeated local time. This
// chooses the earlier occurrence in autumn and advances by the gap in spring.
func resolveWallTime(wall time.Time, location *time.Location) time.Time {
	if location == nil {
		location = time.Local
	}
	_, before := wall.Add(-24 * time.Hour).In(location).Zone()
	result := wall.Add(-time.Duration(before) * time.Second).In(location)
	if _, offset := result.Zone(); offset != before {
		candidate := wall.Add(-time.Duration(offset) * time.Second).In(location)
		if _, actual := candidate.Zone(); actual == offset {
			return candidate
		}
	}
	return result
}
