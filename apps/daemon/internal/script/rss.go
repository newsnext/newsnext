package script

import (
	"context"
	"fmt"

	"github.com/MoeForge/moejs"
)

func parseRSSHost(ctx context.Context, rt *moejs.Runtime, parse func(context.Context, []byte) (any, error)) moejs.NativeFunc {
	return func(_ *moejs.Realm, _ moejs.Value, args []moejs.Value) (moejs.Value, error) {
		if err := ctx.Err(); err != nil {
			return moejs.Undefined(), err
		}
		if parse == nil {
			return moejs.Undefined(), fmt.Errorf("RSS parsing is unavailable")
		}
		var data []byte
		input := moejs.Arg(args, 0)
		if input.IsString() {
			data = []byte(input.String())
		} else if err := rt.ToGoInto(input, &data); err != nil {
			return moejs.Undefined(), err
		}
		value, err := parse(ctx, data)
		if err != nil {
			return moejs.Undefined(), err
		}
		if value == nil {
			return moejs.Undefined(), fmt.Errorf("Cannot parse RSS data")
		}
		return rt.FromGo(value)
	}
}
