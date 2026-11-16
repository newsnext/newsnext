//go:build !windows

package ipc

import (
	"context"
	"net"
)

func Dial(ctx context.Context, endpoint string) (net.Conn, error) {
	return (&net.Dialer{}).DialContext(ctx, "unix", endpoint)
}
