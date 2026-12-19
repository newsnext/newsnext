package script

import (
	"context"
	"math"
	"time"

	"github.com/MoeForge/moejs"

	"newsnext/server/internal/dateparse"
)

// A Source typically maps many items with the same date options. Keep just
// the last successful compilation in this execution, never the reference time.
func dateToMsHost(ctx context.Context) moejs.NativeFunc {
	var format, zone string
	var parse func(string) (int64, bool)
	return func(realm *moejs.Realm, _ moejs.Value, args []moejs.Value) (moejs.Value, error) {
		if err := ctx.Err(); err != nil {
			return moejs.Undefined(), err
		}
		if len(args) == 1 && args[0].IsString() {
			return dateValue(dateparse.Parse(args[0].String())), nil
		}
		input, pattern, timezone := moejs.Arg(args, 0), moejs.Arg(args, 1), moejs.Arg(args, 2)
		if !input.IsString() || !pattern.IsString() || !timezone.IsString() {
			return moejs.Undefined(), realm.TypeError("Expected date, format and timezone strings")
		}
		f, z := pattern.String(), timezone.String()
		if parse == nil || f != format || z != zone {
			if z == "" {
				return moejs.Undefined(), realm.RangeError("Invalid IANA timezone: %s", z)
			}
			compiled, err := dateparse.Compile(f, z)
			if err != nil {
				return moejs.Undefined(), realm.RangeError("%s", err)
			}
			parse, format, zone = compiled, f, z
		}
		return dateValue(parse(input.String())), nil
	}
}

func relativeDateToMsHost(ctx context.Context) moejs.NativeFunc {
	zone, location := "UTC", time.UTC
	return func(realm *moejs.Realm, _ moejs.Value, args []moejs.Value) (moejs.Value, error) {
		if err := ctx.Err(); err != nil {
			return moejs.Undefined(), err
		}
		input, timezone, reference := moejs.Arg(args, 0), moejs.Arg(args, 1), moejs.Arg(args, 2)
		if !input.IsString() || !timezone.IsString() || !reference.IsNumber() {
			return moejs.Undefined(), realm.TypeError("Expected date, timezone and reference timestamp")
		}
		if z := timezone.String(); z != zone {
			loc, err := dateparse.Location(z)
			if err != nil {
				return moejs.Undefined(), realm.RangeError("%s", err)
			}
			zone, location = z, loc
		}
		ms := reference.AsNumber()
		if math.IsNaN(ms) || math.Abs(ms) > 8640000000000000 {
			return moejs.Undefined(), nil
		}
		base := time.UnixMilli(int64(ms)).In(location)
		return dateValue(dateparse.Relative(input.String(), base)), nil
	}
}

func dateValue(ms int64, ok bool) moejs.Value {
	if !ok {
		return moejs.Undefined()
	}
	return moejs.Int(ms)
}
