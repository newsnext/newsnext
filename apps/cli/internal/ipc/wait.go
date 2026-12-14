package ipc

import (
	"context"
	"errors"
	"time"

	"github.com/MoeForge/moego/json"
)

func Wait(ctx context.Context, endpoint string) (json.RawMessage, error) {
	for {
		check, cancel := context.WithTimeout(ctx, time.Second)
		value, err := Call(check, endpoint, "status", map[string]any{})
		cancel()
		if err == nil {
			return value, nil
		}
		if !Unavailable(err) && !errors.Is(err, context.DeadlineExceeded) {
			return nil, err
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(50 * time.Millisecond):
		}
	}
}
