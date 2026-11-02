package main

import (
	"context"
	"net"
	"os/user"

	"github.com/Microsoft/go-winio"
)

func dialDesktop(ctx context.Context, endpoint string) (net.Conn, error) {
	return winio.DialPipeContext(ctx, endpoint)
}

func listenDesktop(endpoint string) (net.Listener, error) {
	account, err := user.Current()
	if err != nil {
		return nil, err
	}
	return winio.ListenPipe(endpoint, &winio.PipeConfig{SecurityDescriptor: "D:P(A;;GA;;;" + account.Uid + ")"})
}
