package cli

import (
	"context"

	"github.com/MoeForge/moego/json"
	"newsnext/cli/internal/ipc"
	daemonruntime "newsnext/server/runtime"
)

func ensureDaemon(ctx context.Context, c configuration, command string) error {
	client, _, err := daemonruntime.Ensure(ctx, daemonruntime.LaunchOptions{
		Root: c.Root, Database: c.Database, Endpoint: c.Endpoint, Resources: c.Resources,
		Start: true, CLI: true, Resume: command != "", Restart: command == "restart",
	}, nil)
	if client != nil {
		client.Close()
	}
	return err
}

func call(ctx context.Context, c configuration, method string, params any) (json.RawMessage, error) {
	value, err := ipc.CallCLI(ctx, c.Endpoint, method, params)
	if err == nil || !ipc.Unavailable(err) {
		return value, err
	}
	if err := ensureDaemon(ctx, c, ""); err != nil {
		return nil, err
	}
	return ipc.CallCLI(ctx, c.Endpoint, method, params)
}
