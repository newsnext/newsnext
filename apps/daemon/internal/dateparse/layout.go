package dateparse

import (
	"fmt"
	"strings"
	"time"
)

type dateLayout struct {
	pattern, shortOffset string
	yearDigits, fraction int
	hasMonth, hasDay     bool
	meridiem, hasOffset  bool
}

func (l dateLayout) parseFields(input string) (time.Time, error) {
	pattern := l.pattern
	if l.meridiem && (strings.Contains(input, "pm") || strings.Contains(input, "am")) {
		pattern = strings.Replace(pattern, "PM", "pm", 1)
	}
	wall, err := time.Parse(pattern, input)
	// Only pad the field that failed. A single y accepts a short year and
	// SSS denotes milliseconds even when the site omits leading zeroes.
	// At most one correction for each of these two fields.
	for attempts := 0; err != nil && attempts < 2; attempts++ {
		e, ok := err.(*time.ParseError)
		if !ok {
			break
		}
		offset, width := len(input)-len(e.ValueElem), 0
		switch {
		case l.yearDigits == 1 && e.LayoutElem == "2006":
			width = 4
		case l.fraction > 1 && strings.HasPrefix(e.LayoutElem, ".0") && strings.HasPrefix(e.ValueElem, "."):
			offset++
			width = l.fraction
		default:
			return wall, err
		}
		n := 0
		for n < width && offset+n < len(input) && input[offset+n] >= '0' && input[offset+n] <= '9' {
			n++
		}
		if n == 0 || n == width {
			break
		}
		input = input[:offset] + strings.Repeat("0", width-n) + input[offset:]
		wall, err = time.Parse(pattern, input)
	}
	return wall, err
}

func (l dateLayout) parse(input string, location *time.Location, now func() time.Time) (int64, bool) {
	wall, err := l.parseFields(input)
	if err != nil && l.shortOffset != "" {
		// X and x accept either hours or hours followed by minutes.
		l.pattern = strings.Replace(l.pattern, l.shortOffset, l.shortOffset+"00", 1)
		wall, err = l.parseFields(input)
	}
	if err != nil {
		return 0, false
	}
	// time.Parse accepts implicit fractional seconds, including ".000",
	// and treats a comma as a decimal point regardless of the layout.
	if strings.ContainsAny(input, ".,") && (strings.Count(input, ".") != strings.Count(l.pattern, ".") ||
		strings.Count(input, ",") != strings.Count(l.pattern, ",")) {
		return 0, false
	}
	if l.yearDigits == 0 || l.yearDigits == 2 {
		// Partial dates use the site's current calendar at parse time. A
		// clock alone means today, even for a transform compiled yesterday.
		ref := now().In(location)
		year, month, day := wall.Date()
		if l.yearDigits == 2 {
			end := ref.Year() + 50
			year = end/100*100 + year%100
			if year >= end {
				year -= 100
			}
		} else {
			year = ref.Year()
			if !l.hasMonth {
				month = ref.Month()
				if !l.hasDay {
					day = ref.Day()
				}
			}
		}
		wall = time.Date(year, month, day, wall.Hour(), wall.Minute(), wall.Second(), wall.Nanosecond(), wall.Location())
		if wall.Month() != month {
			return 0, false
		}
	}
	if !l.hasOffset {
		wall = resolveWallTime(wall, location)
	}
	return wall.UnixMilli(), true
}

// Compile the field's calendar tokens once. Literal text in single quotes is
// copied verbatim, including the 'T' separator in ISO wall-time formats.
func compileLayout(format string) (dateLayout, error) {
	tokens := map[string]string{
		"yyyy": "2006", "y": "2006", "yy": "06", "MMMM": "January", "MMM": "Jan", "MM": "01", "M": "1",
		"dd": "02", "d": "2", "EEEE": "Monday", "EEE": "Mon", "HH": "15", "H": "15", "hh": "03", "h": "3",
		"mm": "04", "m": "4", "ss": "05", "s": "5", "SSS": "000", "SS": "00", "S": "0", "a": "PM",
		"XXX": "Z07:00", "XX": "Z0700", "X": "Z07", "xxx": "-07:00", "xx": "-0700", "x": "-07",
	}
	var layout strings.Builder
	var result dateLayout
	quoted := false
	previousToken := false
	for len(format) > 0 {
		ch := format[0]
		if ch == '\'' {
			previousToken = false
			if strings.HasPrefix(format, "''") {
				layout.WriteByte(ch)
				format = format[2:]
			} else {
				quoted = !quoted
				format = format[1:]
			}
			continue
		}
		if quoted || !isLetter(ch) {
			previousToken = false
			layout.WriteByte(ch)
			format = format[1:]
			continue
		}
		i := 1
		for i < len(format) && format[i] == ch {
			i++
		}
		field := format[:i]
		// Web pages may omit leading zeroes. Keep adjacent fields fixed-width
		// so compact dates such as yyyyMMdd stay unambiguous.
		if !previousToken && (i == len(format) || !isLetter(format[i])) {
			switch field {
			case "MM", "dd", "hh", "mm", "ss":
				field = field[:1]
			}
		}
		token, ok := tokens[field]
		if !ok {
			return dateLayout{}, fmt.Errorf("Unsupported date field token: %s", field)
		}
		switch ch {
		case 'y':
			result.yearDigits = i
		case 'M':
			result.hasMonth = true
		case 'd':
			result.hasDay = true
		case 'a':
			result.meridiem = true
		case 'S':
			result.fraction = i
		case 'X', 'x':
			result.hasOffset = true
			if i == 1 {
				result.shortOffset = token
			}
		}
		previousToken = true
		layout.WriteString(token)
		format = format[i:]
	}
	if quoted {
		return dateLayout{}, fmt.Errorf("Unterminated date field literal")
	}
	result.pattern = layout.String()
	return result, nil
}

func isLetter(ch byte) bool {
	return ch >= 'a' && ch <= 'z' || ch >= 'A' && ch <= 'Z'
}
