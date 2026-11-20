package server

import (
	"strconv"
	"strings"
	"time"

	"github.com/MoeForge/moego/regexp"
)

var rssISODate = regexp.MustCompile(`^([+-][0-9]{6}|[0-9]{4})(?:-([0-9]{2})(?:-([0-9]{2}))?)?(?:[Tt]([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:\.([0-9]+))?)?(?:([Zz])|([+-])([0-9]{2}):?([0-9]{2}))?)?$`)

func rssISOTimestamp(source string) (*int64, bool) {
	parts := rssISODate.FindStringSubmatch(source)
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
	fraction := parts[7] + "000"
	millisecond, _ := strconv.Atoi(fraction[:3])
	if parts[1] == "-000000" || month < 1 || month > 12 || day < 1 || day > 31 || hour > 24 || minute > 59 || second > 59 || (parts[4] != "" && parts[3] == "") || (hour == 24 && (minute != 0 || second != 0 || strings.Trim(parts[7], "0") != "")) {
		return nil, true
	}
	zone := time.UTC
	if parts[4] != "" && parts[8] == "" && parts[9] == "" {
		zone = time.Local
	}
	if parts[9] != "" {
		hours, minutes := value(10, 0), value(11, 0)
		if hours > 23 || minutes > 59 {
			return nil, true
		}
		offset := (hours*60 + minutes) * 60
		if parts[9] == "-" {
			offset = -offset
		}
		zone = time.FixedZone("", offset)
	}
	date := time.Date(year, time.Month(month), day, hour, minute, second, millisecond*int(time.Millisecond), zone).UnixMilli()
	if date < -8640000000000000 || date > 8640000000000000 {
		return nil, true
	}
	return &date, true
}

func rssTimestamp(value any) *int64 {
	source := rssXMLText(value)
	if source == "" {
		return nil
	}
	if timestamp, matched := rssISOTimestamp(source); matched {
		return timestamp
	}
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
	source = strings.Join(strings.FieldsFunc(date.String(), feedWhitespace), " ")
	if space := strings.LastIndexByte(source, ' '); space >= 0 {
		zones := map[string]string{"UT": "+0000", "UTC": "+0000", "GMT": "+0000", "EST": "-0500", "EDT": "-0400", "CST": "-0600", "CDT": "-0500", "MST": "-0700", "MDT": "-0600", "PST": "-0800", "PDT": "-0700"}
		if offset, known := zones[strings.ToUpper(source[space+1:])]; known {
			source = source[:space+1] + offset
		}
	}
	for _, layout := range []string{
		time.RFC1123Z, "Mon, 2 Jan 2006 15:04:05 -0700", "2 Jan 2006 15:04:05 -0700",
		time.RFC822Z, "2 Jan 06 15:04 -0700", "Mon, 2 Jan 2006 15:04 -0700", time.RubyDate,
		"Mon, 2 Jan 06 15:04:05 -0700", "2 Jan 06 15:04:05 -0700",
		"Mon Jan 2 2006 15:04:05 GMT-0700", "Mon, 2 Jan 2006 15:04:05 GMT-0700",
	} {
		if value, err := time.Parse(layout, source); err == nil {
			if !strings.Contains(layout, "2006") && value.Year() >= 2050 {
				value = value.AddDate(-100, 0, 0)
			}
			return pointer(value.UnixMilli())
		}
	}
	for _, layout := range []string{time.DateTime, "2006/01/02", "2006/01/02 15:04:05", time.ANSIC} {
		if value, err := time.ParseInLocation(layout, source, time.Local); err == nil {
			return pointer(value.UnixMilli())
		}
	}
	return nil
}
