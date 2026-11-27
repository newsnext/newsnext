//go:build !windows

package ipc

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"newsnext/server/protocol"
	daemonruntime "newsnext/server/runtime"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
)

func TestCallCLIChecksCompatibilityBeforeSendingBusinessRequest(t *testing.T) {
	for _, test := range []struct {
		name, info string
		sendsEval  bool
	}{
		{"legacy", `{"version":1}`, protocol.CLIProtocolVersion == 1},
		{"missing version metadata", `{}`, false},
		{"desktop version differs", fmt.Sprintf(`{"version":99,"cliVersion":%d}`, protocol.CLIProtocolVersion), true},
		{"CLI version differs", fmt.Sprintf(`{"version":1,"cliVersion":%d}`, protocol.CLIProtocolVersion+1), false},
	} {
		t.Run(test.name, func(t *testing.T) {
			endpoint := filepath.Join("/tmp", "newsnext-rpc-"+NewID())
			listener, err := net.Listen("unix", endpoint)
			if err != nil {
				t.Fatal(err)
			}
			defer listener.Close()
			ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
			defer cancel()
			served := make(chan error, 1)
			go func() {
				connection, err := listener.Accept()
				if err != nil {
					served <- err
					return
				}
				defer connection.Close()
				connection.SetDeadline(time.Now().Add(3 * time.Second))
				reply := func(method, result string) error {
					body, err := ReadFrame(connection, MaxFrame)
					if err != nil {
						return err
					}
					var call Envelope
					if err := json.Unmarshal(body, &call); err != nil {
						return err
					}
					if call.Message.Method != method {
						return fmt.Errorf("got %s, want %s", call.Message.Method, method)
					}
					return WriteFrame(connection, Envelope{Type: "rpc", Message: Message{
						JSONRPC: "2.0", ID: call.Message.ID, Result: json.RawMessage(result),
					}}, MaxFrame)
				}
				if err := reply(protocol.ServerInfoMethod, test.info); err != nil {
					served <- err
					return
				}
				if test.sendsEval {
					served <- reply("javascript.eval", `{"stdout":"ok"}`)
					return
				}
				_, err = ReadFrame(connection, MaxFrame)
				if errors.Is(err, io.EOF) {
					err = nil
				} else {
					err = fmt.Errorf("client did not close without sending a business request: %v", err)
				}
				served <- err
			}()
			result, err := CallCLI(ctx, endpoint, "javascript.eval", map[string]any{"script": "return 1"})
			if test.sendsEval {
				if err != nil || string(result) != `{"stdout":"ok"}` {
					t.Fatalf("compatible command failed: %s, %v", result, err)
				}
			} else if !errors.Is(err, daemonruntime.ErrProtocol) || !strings.Contains(err.Error(), "CLI contract") {
				t.Fatalf("expected CLI protocol error: %v", err)
			}
			if err := <-served; err != nil {
				t.Fatal(err)
			}
		})
	}
}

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
