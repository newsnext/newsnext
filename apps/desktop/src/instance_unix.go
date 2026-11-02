//go:build !windows

package main

import (
	"context"
	"errors"
	"net"
	"os"
	"syscall"
	"time"
)

func dialDesktop(ctx context.Context, endpoint string) (net.Conn, error) {
	return (&net.Dialer{}).DialContext(ctx, "unix", endpoint)
}

func listenDesktop(endpoint string) (net.Listener, error) {
	if info, err := os.Lstat(endpoint); err == nil {
		if info.Mode()&os.ModeSocket == 0 {
			return nil, errors.New("desktop endpoint exists and is not a socket")
		}
		peer, err := net.DialTimeout("unix", endpoint, time.Second)
		if err == nil {
			peer.Close()
			return nil, errors.New("desktop endpoint is already in use")
		}
		if !errors.Is(err, os.ErrNotExist) && !errors.Is(err, syscall.ECONNREFUSED) {
			return nil, err
		}
		if err := os.Remove(endpoint); err != nil && !os.IsNotExist(err) {
			return nil, err
		}
	} else if !os.IsNotExist(err) {
		return nil, err
	}
	listener, err := net.Listen("unix", endpoint)
	if err == nil {
		if err = os.Chmod(endpoint, 0o600); err != nil {
			listener.Close()
			return nil, err
		}
	}
	return listener, err
}
