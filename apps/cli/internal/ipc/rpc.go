package ipc

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net"
	"newsnext/server/protocol"
	daemonruntime "newsnext/server/runtime"
	"os"
	"syscall"

	"github.com/MoeForge/moego/json"
)

const MaxFrame = 64 * 1024 * 1024

func Encode(value any) ([]byte, error) {
	var out bytes.Buffer
	e := json.NewEncoder(&out)
	e.SetEscapeHTML(false)
	if err := e.Encode(value); err != nil {
		return nil, err
	}
	return bytes.TrimSuffix(out.Bytes(), []byte{'\n'}), nil
}
func ReadFrame(input io.Reader, limit int) (json.RawMessage, error) {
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
func WriteAll(output io.Writer, data []byte) error {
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
func WriteFrame(output io.Writer, value any, limit int) error {
	data, err := Encode(value)
	if err != nil {
		return err
	}
	if len(data) == 0 || len(data) > limit {
		return errors.New("Message exceeds size limit")
	}
	var header [4]byte
	binary.NativeEndian.PutUint32(header[:], uint32(len(data)))
	if err := WriteAll(output, header[:]); err != nil {
		return err
	}
	return WriteAll(output, data)
}
func NewID() string {
	var data [16]byte
	if _, err := rand.Read(data[:]); err != nil {
		panic(err)
	}
	return hex.EncodeToString(data[:])
}

type RemoteError struct {
	Code    int            `json:"code"`
	Message string         `json:"message"`
	Data    map[string]any `json:"data"`
}

func (e *RemoteError) Error() string { return e.Message }
func ErrorInfo(err error) map[string]any {
	info := map[string]any{"name": "Error", "code": "SDK_REQUEST_FAILED", "message": err.Error()}
	var rpc *RemoteError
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
func Unavailable(err error) bool {
	return errors.Is(err, os.ErrNotExist) || errors.Is(err, syscall.ECONNREFUSED)
}

type Message struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      string          `json:"id,omitempty"`
	Method  string          `json:"method,omitempty"`
	Params  json.RawMessage `json:"params,omitempty"`
	Result  json.RawMessage `json:"result,omitempty"`
	Error   *RemoteError    `json:"error,omitempty"`
}
type Envelope struct {
	Type    string  `json:"type"`
	Message Message `json:"message"`
}

func Call(ctx context.Context, endpoint, method string, params any) (json.RawMessage, error) {
	return call(ctx, endpoint, method, params, false)
}

// CallCLI checks the daemon contract on the same connection as the operation.
func CallCLI(ctx context.Context, endpoint, method string, params any) (json.RawMessage, error) {
	return call(ctx, endpoint, method, params, true)
}

func checkCLIProtocol(ctx context.Context, connection net.Conn) error {
	body, err := exchange(ctx, connection, protocol.ServerInfoMethod, map[string]any{})
	if err != nil {
		var remote *RemoteError
		if errors.As(err, &remote) {
			return fmt.Errorf("%w: CLI contract unavailable; restart with matching server resources", daemonruntime.ErrProtocol)
		}
		return err
	}
	var info protocol.Info
	if err := json.Unmarshal(body, &info); err != nil {
		return err
	}
	return daemonruntime.CheckCLIProtocol(info)
}

func call(ctx context.Context, endpoint, method string, params any, versioned bool) (json.RawMessage, error) {
	connection, err := Dial(ctx, endpoint)
	if err != nil {
		return nil, err
	}
	defer connection.Close()
	stop := context.AfterFunc(ctx, func() { connection.Close() })
	defer stop()
	if deadline, ok := ctx.Deadline(); ok {
		_ = connection.SetDeadline(deadline)
	}
	if versioned {
		if err := checkCLIProtocol(ctx, connection); err != nil {
			return nil, err
		}
	}
	return exchange(ctx, connection, method, params)
}

func exchange(ctx context.Context, connection net.Conn, method string, params any) (json.RawMessage, error) {
	data, err := Encode(params)
	if err != nil {
		return nil, err
	}
	id := NewID()
	if err := WriteFrame(connection, Envelope{Type: "rpc", Message: Message{JSONRPC: "2.0", ID: id, Method: method, Params: data}}, MaxFrame); err != nil {
		return nil, err
	}
	frame, err := ReadFrame(connection, MaxFrame)
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, err
	}
	var input Envelope
	if err := json.Unmarshal(frame, &input); err != nil {
		return nil, err
	}
	if input.Type != "rpc" || input.Message.JSONRPC != "2.0" {
		return nil, errors.New("Invalid RPC envelope")
	}
	message := input.Message
	if message.Method != "" {
		return nil, fmt.Errorf("Unexpected RPC notification: %s", message.Method)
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
