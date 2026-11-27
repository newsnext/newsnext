package runtime

import (
	"context"
	"errors"
	"fmt"
	"newsnext/server/client"
	"newsnext/server/protocol"
	"path/filepath"

	"github.com/MoeForge/moego/json"
)

var ErrProtocol = errors.New("incompatible server protocol")
var errServerIdentity = errors.New("server identity does not match its runtime metadata")

func Connect(ctx context.Context, root string, notify func(string, json.RawMessage)) (*client.Client, protocol.Info, error) {
	c, actual, err := connectLifecycle(ctx, root, notify)
	if err != nil {
		return nil, actual, err
	}
	if err := checkDesktopProtocol(actual); err != nil {
		c.Close()
		return nil, actual, err
	}
	return c, actual, nil
}

func checkDesktopProtocol(info protocol.Info) error {
	if info.Version != protocol.ProtocolVersion {
		return fmt.Errorf("%w: server %d, client %d; restart the server", ErrProtocol, info.Version, protocol.ProtocolVersion)
	}
	return nil
}

func CheckCLIProtocol(info protocol.Info) error {
	version := info.CLIVersion
	if version == 0 && info.Version > 0 {
		version = 1 // Existing servers implement CLI version 1 without advertising it.
	}
	if version != protocol.CLIProtocolVersion {
		return fmt.Errorf("%w: CLI contract server %d, client %d; restart with matching server resources", ErrProtocol, version, protocol.CLIProtocolVersion)
	}
	return nil
}

func connectLifecycle(ctx context.Context, root string, notify func(string, json.RawMessage)) (*client.Client, protocol.Info, error) {
	info, err := ReadInfo(root)
	if err != nil {
		return nil, protocol.Info{}, err
	}
	c, err := client.Dial(ctx, info.Endpoint, notify)
	if err != nil {
		return nil, protocol.Info{}, err
	}
	var actual protocol.Info
	if err = c.Call(ctx, protocol.ServerInfoMethod, map[string]any{}, &actual); err != nil {
		c.Close()
		var remote *client.RemoteError
		if errors.As(err, &remote) {
			err = fmt.Errorf("%w: %v", ErrProtocol, err)
		}
		return nil, protocol.Info{}, err
	}
	actualRoot, _ := filepath.EvalSymlinks(actual.Root)
	requestedRoot, _ := filepath.EvalSymlinks(root)
	if actualRoot == "" || actualRoot != requestedRoot {
		c.Close()
		return nil, protocol.Info{}, fmt.Errorf("%w: server configuration root mismatch", ErrProtocol)
	}
	if actual.Endpoint != info.Endpoint || actual.PID <= 0 || actual.PID != info.PID {
		c.Close()
		return nil, protocol.Info{}, errServerIdentity
	}
	return c, actual, nil
}
