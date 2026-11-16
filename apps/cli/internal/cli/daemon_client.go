package cli

import (
	"context"
	"encoding/json"
	"errors"
	daemonruntime "newsnext/server/runtime"
	"time"
)

func waitDaemon(ctx context.Context, c configuration) (json.RawMessage, error) {
	for {
		check, cancel := context.WithTimeout(ctx, time.Second)
		value, err := rpc(check, c.Endpoint, "status", map[string]any{}, nil)
		cancel()
		if err == nil {
			return value, nil
		}
		if !unavailable(err) && !errors.Is(err, context.DeadlineExceeded) {
			return nil, err
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(50 * time.Millisecond):
		}
	}
}
func ensureDaemon(ctx context.Context, c configuration) error {
	client, _, err := daemonruntime.Ensure(ctx, daemonruntime.LaunchOptions{Root: c.Root, Database: c.Database, Endpoint: c.Endpoint, Resources: c.Resources, Start: true}, nil)
	if client != nil {
		client.Close()
	}
	return err
}

func call(ctx context.Context, c configuration, method string, params any) (json.RawMessage, error) {
	value, err := rpc(ctx, c.Endpoint, method, params, nil)
	if err == nil || !unavailable(err) {
		return value, err
	}
	if err := ensureDaemon(ctx, c); err != nil {
		return nil, err
	}
	return rpc(ctx, c.Endpoint, method, params, nil)
}
