package dateparse

import (
	"strconv"
	"strings"
	"time"

	"github.com/MoeForge/moego/regexp"
)

var (
	relativeArticle  = regexp.MustCompile(`(^|\s)an?\s`)
	calendarLabel    = regexp.MustCompile(`^[0-9]{4}年`)
	monthDayLabel    = regexp.MustCompile(`^([0-9]{1,2})([-/]|月)([0-9]{1,2})(日?)(?:$|[Tt\s])`)
	relativeDuration = regexp.MustCompile(`^([0-9]+)([个個]?(?:月|星期|小?[时時])|年|周|天|日|分[鐘钟]?|秒[鐘钟]?|years?|y|months?|mo|weeks?|w|days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)`)
	relativeDay      = regexp.MustCompile(`^(今[天日]|today|昨[天日]|yesterday|yday|前天|(?:the)?daybeforeyesterday|明[天日]|tomorrow|[后後][天日]|(?:the)?dayaftertomorrow|(?:周|星期)[一二三四五六天日])(.*)$`)
	relativeClock    = regexp.MustCompile(`^(?:at|在|于)?([0-9]{1,2}):([0-9]{2})(?::([0-9]{2}))?(am|pm)?$`)
	chineseClock     = regexp.MustCompile(`^(?:在|于)?([0-9]{1,2})[点點时時](?:([0-9]{1,2})分(?:([0-9]{1,2})秒)?)?$`)
	relativeUnits    = strings.NewReplacer("半个小时", "30分钟", "半小时", "30分钟", "几", "3", "幾", "3", ",", "")
)

// Relative interprets labels in the timezone of the supplied reference time.
func Relative(input string, base time.Time) (int64, bool) {
	if input == "" || len(input) > 1024 {
		return 0, false
	}
	input = strings.TrimFunc(input, whitespace)
	s := relativeArticle.ReplaceAllString(strings.ToLower(input), "1")
	s = strings.Join(strings.FieldsFunc(relativeUnits.Replace(s), whitespace), "")
	switch s {
	case "刚刚", "刚才", "现在", "justnow", "now":
		return base.UnixMilli(), true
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
	if m := relativeDay.FindStringSubmatch(s); m != nil {
		day := strings.TrimPrefix(strings.TrimPrefix(m[1], "星期"), "周")
		offset := 0
		if weekday := strings.Index("日一二三四五六天", day); weekday >= 0 {
			offset = (weekday/len("日")%7 - int(base.Weekday()) - 7) % 7
		} else {
			switch day {
			case "前天", "daybeforeyesterday", "thedaybeforeyesterday":
				offset = -2
			case "昨天", "昨日", "yesterday", "yday":
				offset = -1
			case "明天", "明日", "tomorrow":
				offset = 1
			case "后天", "后日", "後天", "後日", "dayaftertomorrow", "thedayaftertomorrow":
				offset = 2
			}
		}
		wall := time.Date(base.Year(), base.Month(), base.Day()+offset, 0, 0, 0, 0, time.UTC)
		if m[2] != "" {
			clock := relativeClock.FindStringSubmatch(m[2])
			if clock == nil {
				clock = chineseClock.FindStringSubmatch(m[2])
			}
			if clock == nil {
				return 0, false
			}
			h, _ := strconv.Atoi(clock[1])
			minute, _ := strconv.Atoi(clock[2])
			second, _ := strconv.Atoi(clock[3])
			if h > 23 || minute > 59 || second > 59 {
				return 0, false
			}
			if len(clock) > 4 && clock[4] != "" {
				if h < 1 || h > 12 {
					return 0, false
				}
				h %= 12
				if clock[4] == "pm" {
					h += 12
				}
			}
			wall = wall.Add(time.Duration(h*3600+minute*60+second) * time.Second)
		}
		return resolveWallTime(wall, base.Location()).UnixMilli(), true
	}
	sign := -1
	if strings.HasPrefix(s, "in") || strings.HasSuffix(s, "后") || strings.HasSuffix(s, "後") {
		sign = 1
		s = strings.TrimPrefix(strings.TrimSuffix(strings.TrimSuffix(s, "后"), "後"), "in")
	} else if strings.HasSuffix(s, "前") || strings.HasSuffix(s, "ago") {
		s = strings.TrimSuffix(strings.TrimSuffix(s, "前"), "ago")
	} else if strings.Contains(s, "年") && calendarLabel.MatchString(s) {
		// Year, month and day units in a calendar label are not a duration.
		if strings.HasSuffix(input, "月") {
			input += "1日"
		}
		return absolute(input, base.Location())
	} else if strings.ContainsAny(s, "-/月") {
		if m := monthDayLabel.FindStringSubmatch(input); m != nil && (m[2] == "月") == (m[4] == "日") {
			// Infer the year before validating the day. A label from later
			// today still belongs to today, even if the site's clock is ahead.
			month, _ := strconv.Atoi(m[1])
			day, _ := strconv.Atoi(m[3])
			year := base.Year()
			if month > int(base.Month()) || month == int(base.Month()) && day > base.Day() {
				year--
			}
			separator := m[2]
			if separator == "月" {
				separator = "年"
			}
			return absolute(strconv.Itoa(year)+separator+input, base.Location())
		}
	}
	if s == "" {
		return 0, false
	}
	var months, days, seconds int
	for s != "" {
		m := relativeDuration.FindStringSubmatch(s)
		if m == nil {
			return absolute(input, base.Location())
		}
		n, err := strconv.Atoi(m[1])
		if err != nil || n > 1e9 {
			return 0, false
		}
		n *= sign
		switch strings.TrimLeft(m[2], "个個") {
		case "年", "year", "years", "y":
			months += 12 * n
		case "月", "month", "months", "mo":
			months += n
		case "星期", "周", "week", "weeks", "w":
			days += 7 * n
		case "天", "日", "day", "days", "d":
			days += n
		case "小时", "小時", "时", "時", "hour", "hours", "hr", "hrs", "h":
			seconds += n * 3600
		case "分", "分钟", "分鐘", "minute", "minutes", "min", "mins", "m":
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
	if days != 0 || months != 0 {
		// Calendar units retain local time across DST. Hours and smaller units
		// represent elapsed time and must be applied after resolving the wall clock.
		wall := time.Date(base.Year(), base.Month()+time.Month(months), base.Day()+days, base.Hour(), base.Minute(), base.Second(), base.Nanosecond(), time.UTC)
		base = resolveWallTime(wall, base.Location())
	}
	result := base.UnixMilli() + int64(seconds)*1000
	if result < -8640000000000000 || result > 8640000000000000 {
		return 0, false
	}
	return result, true
}
