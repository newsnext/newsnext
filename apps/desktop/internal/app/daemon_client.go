package app

import (
	"context"
	"io"
	"newsnext/desktop/internal/control"
	daemonprotocol "newsnext/server/protocol"
	daemonruntime "newsnext/server/runtime"
	"os"
	"time"

	"github.com/MoeForge/moego/json"
)

// backend is a desktop client connection. Closing it never stops the server.
type backend struct {
	root        string
	restart     bool
	resume      bool
	connectOnly bool
	client      interface {
		Call(context.Context, string, any, any) error
		Close()
	}
	done       chan struct{}
	onMessage  func(control.Connection)
	background bool
}

func newBackend(onMessage func(control.Connection)) *backend {
	return &backend{done: make(chan struct{}), onMessage: onMessage}
}
func (b *backend) start(ctx context.Context, resources string) (control.Connection, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	c, _, err := daemonruntime.Ensure(ctx, daemonruntime.LaunchOptions{Root: b.root, Database: os.Getenv("NEWSNEXT_DESKTOP_DATABASE"), Endpoint: os.Getenv("NEWSNEXT_DESKTOP_ENDPOINT"), Readonly: os.Getenv("NEWSNEXT_DESKTOP_READONLY") == "1", Resources: resources, Start: !b.connectOnly, Restart: b.restart, Resume: !b.connectOnly && (b.resume || !b.background)}, func(method string, body json.RawMessage) {
		if method == "desktop.connection" {
			var connection control.Connection
			if json.Unmarshal(body, &connection) == nil {
				if b.onMessage != nil {
					b.onMessage(connection)
				}
			}
		}
	})
	if err != nil {
		close(b.done)
		return control.Connection{}, err
	}
	b.client = c
	var connection control.Connection
	if err = c.Call(ctx, "desktop.connect", map[string]int{"version": daemonprotocol.ProtocolVersion}, &connection); err != nil {
		c.Close()
		close(b.done)
		return control.Connection{}, err
	}
	go func() { <-c.Done; close(b.done) }()
	return connection, nil
}

func (b *backend) connection(ctx context.Context) (control.Connection, error) {
	if b.client == nil {
		return control.Connection{}, io.EOF
	}
	var connection control.Connection
	err := b.client.Call(ctx, "desktop.connection", map[string]any{}, &connection)
	return connection, err
}
func (b *backend) close() {
	if b.client != nil {
		b.client.Close()
	}
}
