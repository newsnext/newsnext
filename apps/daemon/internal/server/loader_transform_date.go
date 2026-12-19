package server

import (
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/MoeForge/moego/regexp"
)

func compileFieldDate(op string, options Object) (fieldTransform, error) {
	format, zone := text(options["format"]), text(options["timezone"])
	if zone == "" && format == "" && op == "date_to_ms" {
		return stringTransform(func(s string) any {
			return absoluteFieldDate(s, nil)
		}), nil
	}
	if zone == "" {
		zone = "UTC"
		if op == "date_to_ms" {
			zone = "Asia/Shanghai"
		}
	}
	location, err := time.LoadLocation(zone)
	if err != nil || zone == "Local" {
		return nil, fmt.Errorf("Invalid IANA timezone: %s", zone)
	}
	if op == "relative_date_to_ms" {
		return stringTransform(func(s string) any {
			return relativeFieldDate(s, time.Now().In(location))
		}), nil
	}
	if format == "" {
		return stringTransform(func(s string) any {
			return absoluteFieldDate(s, location)
		}), nil
	}
	layout, err := fieldDateLayout(format)
	if err != nil {
		return nil, err
	}
	return stringTransform(func(input string) any {
		wall, err := time.Parse(layout, input)
		if err != nil {
			return nil
		}
		if wall.Year() == 0 && !strings.Contains(format, "y") {
			wall = wall.AddDate(time.Now().In(location).Year(), 0, 0)
		}
		if !strings.ContainsAny(format, "Xx") {
			wall = resolveFieldWallTime(wall, location)
		}
		return float64(wall.UnixMilli())
	}), nil
}

func absoluteFieldDate(s string, location *time.Location) any {
	s = strings.TrimFunc(s, feedWhitespace)
	if s == "" {
		return nil
	}
	// Preserve explicit offsets. An unzoned wall time belongs to the supplied
	// location, independent of the timezone of the running daemon.
	if date, err := time.Parse(time.RFC3339Nano, s); err == nil {
		return float64(date.UnixMilli())
	}
	if location != nil || strings.ContainsAny(s, " /") {
		for _, layout := range []string{
			time.DateTime, "2006-01-02T15:04:05", time.DateOnly, "2006-01-02 15:04", "2006-01-02T15:04",
			"2006/1/2 15:04:05", "2006/1/2 15:04", "2006/1/2",
		} {
			if date, err := time.Parse(layout, s); err == nil {
				if location == nil {
					location = time.Local
				}
				return float64(resolveFieldWallTime(date, location).UnixMilli())
			}
		}
	}
	if ms := rssTimestamp(s); ms != nil {
		return float64(*ms)
	}
	return nil
}

// Use the pre-transition offset for a skipped or repeated local time. This
// chooses the earlier occurrence in autumn and advances by the gap in spring.
func resolveFieldWallTime(wall time.Time, location *time.Location) time.Time {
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

// Compile the field's calendar tokens once. Literal text in single quotes is
// copied verbatim, including the 'T' separator in ISO wall-time formats.
func fieldDateLayout(format string) (string, error) {
	tokens := map[string]string{
		"yyyy": "2006", "y": "2006", "yy": "06", "MMMM": "January", "MMM": "Jan", "MM": "01", "M": "1",
		"dd": "02", "d": "2", "EEEE": "Monday", "EEE": "Mon", "HH": "15", "H": "15", "hh": "03", "h": "3",
		"mm": "04", "m": "4", "ss": "05", "s": "5", "SSS": "000", "SS": "00", "S": "0", "a": "PM",
		"XXX": "Z07:00", "XX": "Z0700", "X": "Z07", "xxx": "-07:00", "xx": "-0700", "x": "-07",
	}
	var layout strings.Builder
	quoted := false
	for len(format) > 0 {
		ch := format[0]
		if ch == '\'' {
			if strings.HasPrefix(format, "''") {
				layout.WriteByte(ch)
				format = format[2:]
			} else {
				quoted = !quoted
				format = format[1:]
			}
			continue
		}
		if quoted || !(ch >= 'a' && ch <= 'z' || ch >= 'A' && ch <= 'Z') {
			layout.WriteByte(ch)
			format = format[1:]
			continue
		}
		i := 1
		for i < len(format) && format[i] == ch {
			i++
		}
		token, ok := tokens[format[:i]]
		if !ok {
			return "", fmt.Errorf("Unsupported date field token: %s", format[:i])
		}
		layout.WriteString(token)
		format = format[i:]
	}
	if quoted {
		return "", fmt.Errorf("Unterminated date field literal")
	}
	return layout.String(), nil
}

var (
	relativeArticle  = regexp.MustCompile(`(^|\s)an?\s`)
	relativeDuration = regexp.MustCompile(`^([0-9]+)([个個]?(?:月|星期|小?时|[時点點])|年|周|天|日|分[鐘钟]?|秒[鐘钟]?|years?|y|months?|mo|weeks?|w|days?|ds?|hours?|hrs?|hs?|minutes?|mins?|ms?|seconds?|secs?|s)`)
	relativeDay      = regexp.MustCompile(`^(今[天日]|to?day?|昨[天日]|y(?:ester)?day?|前天|(?:the)?d(?:ay)?b(?:eforeyesterda)?y|明[天日]|tomorrow|[后後][天日]|(?:the)?dayaftertomorrow|(?:周|星期)[一二三四五六天日])(?:at|在|于)?(.*)$`)
	relativeClock    = regexp.MustCompile(`^([0-9]{1,2}):([0-9]{2})(?::([0-9]{2}))?(am|pm)?$`)
	relativeUnits    = strings.NewReplacer("半个小时", "30分钟", "半小时", "30分钟", "几", "3", "幾", "3", ",", "")
)

func relativeFieldDate(input string, base time.Time) any {
	if input == "" || len(input) > 1024 {
		return nil
	}
	s := relativeArticle.ReplaceAllString(strings.ToLower(input), "1")
	s = strings.Join(strings.FieldsFunc(relativeUnits.Replace(s), feedWhitespace), "")
	switch s {
	case "刚刚", "刚才", "现在", "justnow", "now":
		return float64(base.UnixMilli())
	case "lastweek", "上周", "上个周", "上星期", "上个星期":
		s = "1w"
	case "nextweek", "下周", "下个周", "下星期", "下个星期":
		s = "in1w"
	case "lastmonth", "上个月", "上月":
		s = "1mo"
	case "nextmonth", "下个月", "下月":
		s = "in1mo"
	case "lastyear", "去年", "上一年":
		s = "1y"
	case "nextyear", "明年", "下一年":
		s = "in1y"
	}
	sign := -1
	if m := relativeDay.FindStringSubmatch(s); m != nil {
		day := strings.TrimPrefix(strings.TrimPrefix(m[1], "星期"), "周")
		offset := 0
		if weekday := strings.Index("日一二三四五六天", day); weekday >= 0 {
			offset = (weekday/len("日")%7 - int(base.Weekday()) - 7) % 7
		} else {
			switch day {
			case "昨天", "昨日", "yesterday", "yesterda", "yday", "yda":
				offset = -1
			case "明天", "明日", "tomorrow":
				offset = 1
			case "后天", "后日", "後天", "後日", "dayaftertomorrow", "thedayaftertomorrow":
				offset = 2
			case "今天", "今日", "today", "toda", "tda", "tday":
			default:
				offset = -2
			}
		}
		wall := time.Date(base.Year(), base.Month(), base.Day()+offset, 0, 0, 0, 0, time.UTC)
		s, sign = m[2], 1
		if s == "" {
			return float64(resolveFieldWallTime(wall, base.Location()).UnixMilli())
		}
		if clock := relativeClock.FindStringSubmatch(s); clock != nil {
			h, _ := strconv.Atoi(clock[1])
			minute, _ := strconv.Atoi(clock[2])
			second, _ := strconv.Atoi(clock[3])
			if h > 23 || minute > 59 || second > 59 || clock[4] != "" && (h < 1 || h > 12) {
				return nil
			}
			if clock[4] != "" {
				h %= 12
				if clock[4] == "pm" {
					h += 12
				}
			}
			wall = wall.Add(time.Duration(h*3600+minute*60+second) * time.Second)
			return float64(resolveFieldWallTime(wall, base.Location()).UnixMilli())
		}
		base = resolveFieldWallTime(wall, base.Location())
	} else if strings.HasPrefix(s, "in") || strings.HasSuffix(s, "后") || strings.HasSuffix(s, "後") {
		sign = 1
		s = strings.TrimPrefix(strings.TrimSuffix(strings.TrimSuffix(s, "后"), "後"), "in")
	} else {
		s = strings.TrimSuffix(strings.TrimSuffix(s, "前"), "ago")
	}
	if s == "" {
		return nil
	}
	var months, days, seconds int
	for s != "" {
		m := relativeDuration.FindStringSubmatch(s)
		if m == nil {
			// Month/day labels in a timeline refer to the site's current year.
			if len(input) >= 5 && input[2] == '-' {
				return absoluteFieldDate(strconv.Itoa(base.Year())+"-"+input, base.Location())
			}
			return absoluteFieldDate(input, nil)
		}
		n, err := strconv.Atoi(m[1])
		if err != nil || n > 1e9 {
			return nil
		}
		n *= sign
		switch strings.TrimLeft(m[2], "个個") {
		case "年", "year", "years", "y":
			months += 12 * n
		case "月", "month", "months", "mo":
			months += n
		case "星期", "周", "week", "weeks", "w":
			days += 7 * n
		case "天", "日", "day", "days", "d", "ds":
			days += n
		case "小时", "时", "時", "点", "點", "hour", "hours", "hr", "hrs", "h", "hs":
			seconds += n * 3600
		case "分", "分钟", "分鐘", "minute", "minutes", "min", "mins", "m", "ms":
			seconds += n * 60
		default:
			seconds += n
		}
		s = s[len(m[0]):]
	}
	if months != 0 {
		// End-of-month arithmetic clamps August 31 + 1 month to September 30.
		last := time.Date(base.Year(), base.Month()+time.Month(months)+1, 0, 0, 0, 0, 0, time.UTC).Day()
		days += min(last-base.Day(), 0)
	}
	result := base.AddDate(0, months, days).UnixMilli() + int64(seconds)*1000
	if result < -8640000000000000 || result > 8640000000000000 {
		return nil
	}
	return float64(result)
}
