package feedvalue

import (
	"time"

	"newsnext/server/internal/dateparse"
)

func compileFieldDate(op string, options map[string]any) (Transform, error) {
	zone := text(options["timezone"])
	if op == "relative_date_to_ms" {
		if zone == "" {
			zone = "UTC"
		}
		location, err := dateparse.Location(zone)
		if err != nil {
			return nil, err
		}
		return stringTransform(func(s string) any {
			return fieldTimestamp(dateparse.Relative(s, time.Now().In(location)))
		}), nil
	}
	parse, err := dateparse.Compile(text(options["format"]), zone)
	if err != nil {
		return nil, err
	}
	return stringTransform(func(s string) any { return fieldTimestamp(parse(s)) }), nil
}

func fieldTimestamp(ms int64, ok bool) any {
	if !ok {
		return nil
	}
	return float64(ms)
}
