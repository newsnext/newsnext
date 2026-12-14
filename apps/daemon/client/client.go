package client

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"newsnext/server/protocol"
	"strconv"
	"sync"
	"time"

	"github.com/MoeForge/moego/json"
)

type response struct {
	Type    string `json:"type"`
	Message struct {
		JSONRPC string          `json:"jsonrpc"`
		ID      string          `json:"id"`
		Method  string          `json:"method"`
		Params  json.RawMessage `json:"params"`
		Result  json.RawMessage `json:"result"`
		Error   *struct {
			Code    int    `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	} `json:"message"`
}
type Client struct {
	conn    net.Conn
	mu      sync.Mutex
	writeMu sync.Mutex
	pending map[string]chan response
	next    uint64
	Done    chan struct{}
	once    sync.Once
	notify  func(string, json.RawMessage)
}

func Dial(ctx context.Context, endpoint string, notify func(string, json.RawMessage)) (*Client, error) {
	conn, err := dial(ctx, endpoint)
	if err != nil {
		return nil, err
	}
	c := &Client{conn: conn, pending: map[string]chan response{}, Done: make(chan struct{}), notify: notify}
	go c.read()
	return c, nil
}
func (c *Client) Close() { c.once.Do(func() { c.conn.Close(); close(c.Done) }) }
func (c *Client) read() {
	defer c.Close()
	for {
		var header [4]byte
		if _, err := io.ReadFull(c.conn, header[:]); err != nil {
			return
		}
		size := binary.NativeEndian.Uint32(header[:])
		if size == 0 || size > protocol.MaxFrameBytes {
			return
		}
		body := make([]byte, size)
		if _, err := io.ReadFull(c.conn, body); err != nil {
			return
		}
		var frame response
		if json.Unmarshal(body, &frame) != nil || frame.Type != "rpc" || frame.Message.JSONRPC != "2.0" {
			return
		}
		if frame.Message.ID == "" {
			if c.notify != nil {
				c.notify(frame.Message.Method, frame.Message.Params)
			}
			continue
		}
		c.mu.Lock()
		pending := c.pending[frame.Message.ID]
		c.mu.Unlock()
		if pending != nil {
			select {
			case pending <- frame:
			default:
			}
		}
	}
}
func (c *Client) Call(ctx context.Context, method string, params any, result any) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	c.mu.Lock()
	if len(c.pending) >= 64 {
		c.mu.Unlock()
		return errors.New("too many server requests")
	}
	c.next++
	id := strconv.FormatUint(c.next, 10)
	reply := make(chan response, 1)
	c.pending[id] = reply
	c.mu.Unlock()
	defer func() { c.mu.Lock(); delete(c.pending, id); c.mu.Unlock() }()
	body, err := json.Marshal(map[string]any{"type": "rpc", "message": map[string]any{"jsonrpc": "2.0", "id": id, "method": method, "params": params}})
	if err != nil {
		return err
	}
	if len(body) > protocol.MaxFrameBytes {
		return errors.New("server request exceeds limit")
	}
	var header [4]byte
	binary.NativeEndian.PutUint32(header[:], uint32(len(body)))
	c.writeMu.Lock()
	select {
	case <-c.Done:
		c.writeMu.Unlock()
		return io.EOF
	default:
	}
	deadline := time.Now().Add(15 * time.Second)
	if limit, ok := ctx.Deadline(); ok && limit.Before(deadline) {
		deadline = limit
	}
	c.conn.SetWriteDeadline(deadline)
	packet := append(header[:], body...)
	for len(packet) > 0 && err == nil {
		var n int
		n, err = c.conn.Write(packet)
		packet = packet[n:]
		if n == 0 && err == nil {
			err = io.ErrShortWrite
		}
	}
	c.writeMu.Unlock()
	if err != nil {
		c.Close()
		return err
	}
	finish := func(frame response) error {
		if frame.Message.Error != nil {
			return &RemoteError{Message: frame.Message.Error.Message}
		}
		if result != nil {
			return json.Unmarshal(frame.Message.Result, result)
		}
		return nil
	}
	select {
	case frame := <-reply:
		return finish(frame)
	case <-c.Done:
		// The final response may arrive immediately before server shutdown closes IPC.
		select {
		case frame := <-reply:
			return finish(frame)
		default:
			return io.EOF
		}

	case <-ctx.Done():
		return fmt.Errorf("server %s: %w", method, ctx.Err())
	}
}

type RemoteError struct{ Message string }

func (e *RemoteError) Error() string { return e.Message }
