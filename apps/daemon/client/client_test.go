package client

import (
	"context"
	"encoding/binary"
	"io"
	"net"
	"newsnext/server/protocol"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
)

func pipeClient(t *testing.T) (*Client, net.Conn) {
	t.Helper()
	local, remote := net.Pipe()
	client := &Client{conn: local, pending: map[string]chan response{}, Done: make(chan struct{})}
	go client.read()
	t.Cleanup(func() { client.Close(); remote.Close() })
	return client, remote
}

func TestFinalResponseSurvivesImmediateServerClose(t *testing.T) {
	for range 50 {
		c, server := pipeClient(t)
		go func() {
			defer server.Close()
			var header [4]byte
			if _, err := io.ReadFull(server, header[:]); err != nil {
				return
			}
			body := make([]byte, binary.NativeEndian.Uint32(header[:]))
			if _, err := io.ReadFull(server, body); err != nil {
				return
			}
			var request response
			if json.Unmarshal(body, &request) != nil {
				return
			}
			body, _ = json.Marshal(map[string]any{"type": "rpc", "message": map[string]any{"jsonrpc": "2.0", "id": request.Message.ID, "result": map[string]any{"stopped": true}}})
			binary.NativeEndian.PutUint32(header[:], uint32(len(body)))
			server.Write(append(header[:], body...))
		}()
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		var result struct {
			Stopped bool `json:"stopped"`
		}
		err := c.Call(ctx, "server.shutdown", map[string]any{}, &result)
		cancel()
		if err != nil || !result.Stopped {
			t.Fatalf("final response lost: %+v, %v", result, err)
		}
	}
}

func TestClientRejectsOversizedFrame(t *testing.T) {
	c, server := pipeClient(t)
	go func() {
		var header [4]byte
		binary.NativeEndian.PutUint32(header[:], protocol.MaxFrameBytes+1)
		server.Write(header[:])
	}()
	select {
	case <-c.Done:
	case <-time.After(time.Second):
		t.Fatal("oversized frame was accepted")
	}
}
