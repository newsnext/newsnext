package script

import (
	"context"
	"uuid"

	"github.com/MoeForge/moejs"
)

func generateUUID(ctx context.Context) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	return uuid.NewV4().String(), nil
}

func uuidHost(ctx context.Context) moejs.NativeFunc {
	return func(_ *moejs.Realm, _ moejs.Value, _ []moejs.Value) (moejs.Value, error) {
		value, err := generateUUID(ctx)
		if err != nil {
			return moejs.Undefined(), err
		}
		return moejs.String(value), nil
	}
}
