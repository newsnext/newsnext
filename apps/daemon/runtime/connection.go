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

func Connect(ctx context.Context, root string, notify func(string, json.RawMessage)) (*client.Client, protocol.Info, error) {
	info, err := ReadInfo(root)
	if err != nil {
		return nil, protocol.Info{}, err
	}
	c, err := client.Dial(ctx, info.Endpoint, notify)
	if err != nil {
		return nil, protocol.Info{}, err
	}
	var actual protocol.Info
	if err = c.Call(ctx, "server.info", map[string]any{}, &actual); err != nil {
		c.Close()
		var remote *client.RemoteError
		if errors.As(err, &remote) {
			err = fmt.Errorf("%w: %v", ErrProtocol, err)
		}
		return nil, protocol.Info{}, err
	}
	if actual.Version != protocol.ProtocolVersion {
		c.Close()
		return nil, actual, fmt.Errorf("%w: server %d, client %d; restart the server", ErrProtocol, actual.Version, protocol.ProtocolVersion)
	}
	actualRoot, _ := filepath.EvalSymlinks(actual.Root)
	requestedRoot, _ := filepath.EvalSymlinks(root)
	if actualRoot == "" || actualRoot != requestedRoot {
		c.Close()
		return nil, protocol.Info{}, fmt.Errorf("%w: server configuration root mismatch", ErrProtocol)
	}
	return c, actual, nil
}
