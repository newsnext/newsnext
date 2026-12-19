package script

import (
	"context"

	"github.com/MoeForge/moejs"

	"newsnext/server/internal/feedvalue"
)

func parseCompactNumberHost(ctx context.Context) moejs.NativeFunc {
	return func(realm *moejs.Realm, _ moejs.Value, args []moejs.Value) (moejs.Value, error) {
		if err := ctx.Err(); err != nil {
			return moejs.Undefined(), err
		}
		input := moejs.Arg(args, 0)
		var value any
		switch {
		case input.IsString():
			value = input.String()
		case input.IsNumber():
			value = input.AsNumber()
		default:
			return moejs.Undefined(), realm.TypeError("parseCompactNumber expects text or a number")
		}
		n, ok := feedvalue.ParseCompactNumber(value)
		if !ok {
			return moejs.Undefined(), ctx.Err()
		}
		return moejs.Number(n), ctx.Err()
	}
}
