//go:build !windows

package ipc

import (
	"context"
	"net"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestCallRejectsNotifications(t *testing.T) {
	endpoint := filepath.Join("/tmp", "newsnext-rpc-"+NewID())
	listener, err := net.Listen("unix", endpoint)
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	served := make(chan error, 1)
	go func() {
		connection, err := listener.Accept()
		if err != nil {
			served <- err
			return
		}
		defer connection.Close()
		stop := context.AfterFunc(ctx, func() { connection.Close() })
		defer stop()
		if _, err := ReadFrame(connection, MaxFrame); err != nil {
			served <- err
			return
		}
		served <- WriteFrame(connection, Envelope{Type: "rpc", Message: Message{JSONRPC: "2.0", Method: "unexpected"}}, MaxFrame)
	}()
	if _, err := Call(ctx, endpoint, "status", map[string]any{}); err == nil || !strings.Contains(err.Error(), "Unexpected RPC notification: unexpected") {
		t.Fatalf("expected protocol error, got %v", err)
	}
	if err := <-served; err != nil {
		t.Fatal(err)
	}
}
