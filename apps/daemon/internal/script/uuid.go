package script

import (
	"context"

	"github.com/MoeForge/moejs"
	"github.com/google/uuid"
)

func generateUUID(ctx context.Context) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	value, err := uuid.NewRandom()
	if err != nil {
		return "", err
	}
	return value.String(), nil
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
