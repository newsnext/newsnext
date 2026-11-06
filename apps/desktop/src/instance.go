package main

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"net"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/gofrs/flock"
	"newsnext/desktop/src/internal/protocol"
)

// The native owner and its endpoint outlive a failed Go server child. The child's
// separate resource lock remains held until its databases have drained.
type desktopInstance struct {
	lock     *flock.Flock
	owned    atomic.Bool
	mu       sync.Mutex
	listener net.Listener
	endpoint string
	closed   bool
	peers    map[net.Conn]struct{}
}

func claimDesktop(root string) (*desktopInstance, error) {
	directory := filepath.Join(root, "runtime", "desktop")
	if err := os.MkdirAll(directory, 0o700); err != nil {
		return nil, err
	}
	lock := flock.New(filepath.Join(directory, "shell.lock"))
	owned, err := lock.TryLock()
	if err != nil {
		lock.Close()
		return nil, err
	}
	instance := &desktopInstance{lock: lock, peers: make(map[net.Conn]struct{})}
	instance.owned.Store(owned)
	return instance, nil
}

func (i *desktopInstance) owns() bool { return i.owned.Load() }

var errDesktopClosing = errors.New("desktop is closing")

type desktopRPC struct {
	Type    string `json:"type"`
	Message struct {
		JSONRPC string           `json:"jsonrpc"`
		ID      string           `json:"id,omitempty"`
		Method  string           `json:"method,omitempty"`
		Params  json.RawMessage  `json:"params,omitempty"`
		Result  *protocol.Status `json:"result,omitempty"`
		Error   *desktopRPCError `json:"error,omitempty"`
	} `json:"message"`
}

type desktopRPCError struct {
	Code    int               `json:"code"`
	Message string            `json:"message"`
	Data    map[string]string `json:"data,omitempty"`
}

func (e *desktopRPCError) Error() string { return e.Message }

func (i *desktopInstance) attach(ctx context.Context, endpoint string, background bool, params json.RawMessage, handle func(context.Context, string, json.RawMessage) (*protocol.Status, error)) (bool, error) {
	endpoint += ".desktop"
	if !i.owns() {
		forwardCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
		defer cancel()
		method := "open"
		if background {
			method = "background"
		}
		for {
			_, err := desktopCall(forwardCtx, endpoint, method, params)
			if err == nil {
				return false, nil
			}
			if forwardCtx.Err() != nil {
				return false, forwardCtx.Err()
			}
			var remote *desktopRPCError
			disconnected := errors.Is(err, io.EOF) || errors.Is(err, net.ErrClosed) || errors.As(err, &remote) && remote.Data["code"] == "RPC_DISCONNECTED"
			if !errors.Is(err, os.ErrNotExist) && !errors.Is(err, syscall.ECONNREFUSED) && !disconnected {
				return false, err
			}
			i.mu.Lock()
			if i.closed {
				i.mu.Unlock()
				return false, errDesktopClosing
			}
			owned, err := i.lock.TryLock()
			if owned {
				i.owned.Store(true)
			}
			i.mu.Unlock()
			if err != nil {
				return false, err
			}
			if owned {
				break
			}
			select {
			case <-forwardCtx.Done():
				return false, forwardCtx.Err()
			case <-time.After(50 * time.Millisecond):
			}
		}
	}
	i.mu.Lock()
	defer i.mu.Unlock()
	if i.closed || ctx.Err() != nil {
		return false, errDesktopClosing
	}
	if i.listener != nil {
		if endpoint != i.endpoint {
			return false, errors.New("desktop endpoint changed during recovery")
		}
		return true, nil
	}
	listener, err := listenDesktop(endpoint)
	if err != nil {
		return false, err
	}
	i.listener, i.endpoint = listener, endpoint
	go i.serve(ctx, listener, handle)
	return true, nil
}

func (i *desktopInstance) serve(ctx context.Context, listener net.Listener, handle func(context.Context, string, json.RawMessage) (*protocol.Status, error)) {
	for {
		peer, err := listener.Accept()
		if err != nil {
			return
		}
		i.mu.Lock()
		if i.closed || len(i.peers) >= 64 {
			i.mu.Unlock()
			peer.Close()
			continue
		}
		i.peers[peer] = struct{}{}
		i.mu.Unlock()
		go func() {
			defer func() {
				peer.Close()
				i.mu.Lock()
				delete(i.peers, peer)
				i.mu.Unlock()
			}()
			_ = peer.SetDeadline(time.Now().Add(30 * time.Second))
			var request desktopRPC
			if readDesktopFrame(peer, &request) != nil || request.Type != "rpc" || request.Message.JSONRPC != "2.0" || request.Message.ID == "" || len(request.Message.ID) > 256 {
				return
			}
			requestCtx, cancel := context.WithTimeout(ctx, 25*time.Second)
			defer cancel()
			method := request.Message.Method
			if method == "stop" {
				method = "status"
			}
			status, err := handle(requestCtx, method, request.Message.Params)
			response := desktopRPC{Type: "rpc"}
			response.Message.JSONRPC, response.Message.ID = "2.0", request.Message.ID
			if err != nil {
				response.Message.Error = &desktopRPCError{Code: -32000, Message: err.Error()}
				if ctx.Err() != nil || errors.Is(err, errDesktopClosing) {
					response.Message.Error.Data = map[string]string{"code": "RPC_DISCONNECTED"}
				}
			} else {
				response.Message.Result = status
			}
			_ = writeDesktopFrame(peer, response)
			// Acknowledge explicit stop before shutdown closes this endpoint.
			if request.Message.Method == "stop" && err == nil {
				_, _ = handle(requestCtx, "stop", nil)
			}
		}()
	}
}

func (i *desktopInstance) close() {
	i.mu.Lock()
	defer i.mu.Unlock()
	if i.closed {
		return
	}
	i.closed = true
	if i.listener != nil {
		i.listener.Close()
	}
	for peer := range i.peers {
		peer.Close()
	}
	_ = i.lock.Close()
	i.owned.Store(false)
}

func desktopCall(ctx context.Context, endpoint, method string, params json.RawMessage) (*protocol.Status, error) {
	peer, err := dialDesktop(ctx, endpoint)
	if err != nil {
		return nil, err
	}
	defer peer.Close()
	stop := context.AfterFunc(ctx, func() { peer.Close() })
	defer stop()
	if deadline, ok := ctx.Deadline(); ok {
		_ = peer.SetDeadline(deadline)
	}
	request := desktopRPC{Type: "rpc"}
	request.Message.JSONRPC, request.Message.ID, request.Message.Method = "2.0", "desktop", method
	request.Message.Params = params
	if err := writeDesktopFrame(peer, request); err != nil {
		return nil, err
	}
	var response desktopRPC
	if err := readDesktopFrame(peer, &response); err != nil {
		return nil, err
	}
	if response.Type != "rpc" || response.Message.JSONRPC != "2.0" || response.Message.ID != request.Message.ID {
		return nil, errors.New("invalid desktop response")
	}
	if response.Message.Error != nil {
		return nil, response.Message.Error
	}
	if response.Message.Result == nil {
		return nil, errors.New("missing desktop status")
	}
	return response.Message.Result, nil
}

func readDesktopFrame(reader io.Reader, value any) error {
	var header [4]byte
	if _, err := io.ReadFull(reader, header[:]); err != nil {
		return err
	}
	size := binary.NativeEndian.Uint32(header[:])
	if size == 0 || size >= maxControlBytes {
		return errors.New("invalid desktop frame size")
	}
	payload := make([]byte, int(size))
	if _, err := io.ReadFull(reader, payload); err != nil {
		return err
	}
	return json.Unmarshal(payload, value)
}

func writeDesktopFrame(writer io.Writer, value any) error {
	data, err := json.Marshal(value)
	if err != nil {
		return err
	}
	if len(data) >= maxControlBytes {
		return errors.New("desktop frame exceeds size limit")
	}
	var header [4]byte
	binary.NativeEndian.PutUint32(header[:], uint32(len(data)))
	for _, part := range [][]byte{header[:], data} {
		for len(part) > 0 {
			written, err := writer.Write(part)
			if err != nil {
				return err
			}
			if written == 0 {
				return io.ErrShortWrite
			}
			part = part[written:]
		}
	}
	return nil
}
