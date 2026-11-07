package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"syscall"
	"time"
)

const maxFrame = 64 * 1024 * 1024

func encode(value any) ([]byte, error) {
	var out bytes.Buffer
	e := json.NewEncoder(&out)
	e.SetEscapeHTML(false)
	if err := e.Encode(value); err != nil {
		return nil, err
	}
	return bytes.TrimSuffix(out.Bytes(), []byte{'\n'}), nil
}
func readFrame(input io.Reader, limit int) (json.RawMessage, error) {
	var header [4]byte
	if _, err := io.ReadFull(input, header[:]); err != nil {
		return nil, err
	}
	size := binary.NativeEndian.Uint32(header[:])
	if size == 0 || uint64(size) > uint64(limit) {
		return nil, errors.New("Invalid frame length")
	}
	payload := make([]byte, int(size))
	if _, err := io.ReadFull(input, payload); err != nil {
		return nil, err
	}
	if !json.Valid(payload) {
		return nil, errors.New("Invalid JSON frame")
	}
	return payload, nil
}
func writeBytes(output io.Writer, payload []byte, limit int) error {
	if len(payload) == 0 || len(payload) > limit {
		return errors.New("Message exceeds size limit")
	}
	var header [4]byte
	binary.NativeEndian.PutUint32(header[:], uint32(len(payload)))
	if err := writeAll(output, header[:]); err != nil {
		return err
	}
	return writeAll(output, payload)
}
func writeAll(output io.Writer, data []byte) error {
	for len(data) > 0 {
		n, err := output.Write(data)
		if err != nil {
			return err
		}
		if n == 0 {
			return io.ErrShortWrite
		}
		data = data[n:]
	}
	return nil
}
func writeFrame(output io.Writer, value any, limit int) error {
	data, err := encode(value)
	if err != nil {
		return err
	}
	return writeBytes(output, data, limit)
}
func newID() string {
	var data [16]byte
	if _, err := rand.Read(data[:]); err != nil {
		panic(err)
	}
	return hex.EncodeToString(data[:])
}

type rpcError struct {
	Code    int            `json:"code"`
	Message string         `json:"message"`
	Data    map[string]any `json:"data"`
}

func (e *rpcError) Error() string { return e.Message }
func errorInfo(err error) map[string]any {
	info := map[string]any{"name": "Error", "code": "SDK_REQUEST_FAILED", "message": err.Error()}
	var rpc *rpcError
	if errors.As(err, &rpc) {
		for k, v := range rpc.Data {
			info[k] = v
		}
		info["message"] = rpc.Message
	}
	var timeout net.Error
	if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &timeout) && timeout.Timeout()) {
		info["code"] = "TIMEOUT"
	}
	if errors.Is(err, context.Canceled) {
		info["code"] = "ABORTED"
	}
	return info
}
func unavailable(err error) bool {
	return errors.Is(err, os.ErrNotExist) || os.IsNotExist(err) || errors.Is(err, syscall.ECONNREFUSED)
}

type rpcMessage struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      string          `json:"id,omitempty"`
	Method  string          `json:"method,omitempty"`
	Params  json.RawMessage `json:"params,omitempty"`
	Result  json.RawMessage `json:"result,omitempty"`
	Error   *rpcError       `json:"error,omitempty"`
}
type envelope struct {
	Type    string     `json:"type"`
	Message rpcMessage `json:"message"`
}

func rpc(ctx context.Context, endpoint, method string, params any, notify func(string, json.RawMessage) error) (json.RawMessage, error) {
	return rpcIdle(ctx, endpoint, method, params, 0, notify)
}

func rpcIdle(ctx context.Context, endpoint, method string, params any, idle time.Duration, notify func(string, json.RawMessage) error) (json.RawMessage, error) {
	connection, err := dial(ctx, endpoint)
	if err != nil {
		return nil, err
	}
	defer connection.Close()
	stop := context.AfterFunc(ctx, func() { connection.Close() })
	defer stop()
	if deadline, ok := ctx.Deadline(); ok {
		_ = connection.SetDeadline(deadline)
	}
	data, err := encode(params)
	if err != nil {
		return nil, err
	}
	id := newID()
	if idle > 0 {
		_ = connection.SetWriteDeadline(time.Now().Add(idle))
	}
	if err := writeFrame(connection, envelope{Type: "rpc", Message: rpcMessage{JSONRPC: "2.0", ID: id, Method: method, Params: data}}, maxFrame); err != nil {
		return nil, err
	}
	for {
		if idle > 0 {
			_ = connection.SetReadDeadline(time.Now().Add(idle))
		}
		frame, err := readFrame(connection, maxFrame)
		if err != nil {
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
			return nil, err
		}
		var input envelope
		if err := json.Unmarshal(frame, &input); err != nil {
			return nil, err
		}
		if input.Type != "rpc" || input.Message.JSONRPC != "2.0" {
			return nil, errors.New("Invalid RPC envelope")
		}
		message := input.Message
		if message.Method != "" {
			if notify != nil {
				if err := notify(message.Method, message.Params); err != nil {
					return nil, err
				}
			}
			continue
		}
		if message.ID != id {
			return nil, fmt.Errorf("Invalid RPC response ID: %s", message.ID)
		}
		if message.Error != nil {
			return nil, message.Error
		}
		if message.Result == nil {
			return nil, errors.New("Missing RPC result")
		}
		return message.Result, nil
	}
}
