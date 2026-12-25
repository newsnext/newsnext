package server

import (
	"context"
	"encoding/binary"
	"errors"
	"io"
	"net"
	"sync"
	"time"

	"github.com/MoeForge/moego/json"
)

const maxIPCBytes = 64 * 1024 * 1024

type rpcMessage struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      string          `json:"id,omitempty"`
	Method  string          `json:"method,omitempty"`
	Params  json.RawMessage `json:"params,omitempty"`
	Result  json.RawMessage `json:"result,omitempty"`
	Error   *rpcError       `json:"error,omitempty"`
}
type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
	Data    *Error `json:"data,omitempty"`
}
type rpcEnvelope struct {
	Type    string     `json:"type"`
	Message rpcMessage `json:"message"`
}
type rpcReply struct {
	value json.RawMessage
	err   error
}
type Peer struct {
	conn          net.Conn
	ctx           context.Context
	cancel        context.CancelFunc
	mu, writeMu   sync.Mutex
	pending       map[string]chan rpcReply
	inbound       map[string]context.CancelFunc
	connectionID  string
	desktopToken  string
	handler       func(context.Context, string, json.RawMessage, *Peer) (any, error)
	register      func(*Peer, Object) error
	onClose       func()
	closedHook    func()
	afterResponse func(string)
	once          sync.Once
}

func newPeer(conn net.Conn) *Peer {
	ctx, cancel := context.WithCancel(context.Background())
	return &Peer{conn: conn, ctx: ctx, cancel: cancel, pending: map[string]chan rpcReply{}, inbound: map[string]context.CancelFunc{}}
}
func (p *Peer) Close() error {
	p.once.Do(func() {
		p.cancel()
		p.conn.Close()
		p.mu.Lock()
		for _, cancel := range p.inbound {
			cancel()
		}
		hook := p.onClose
		p.mu.Unlock()
		if hook != nil {
			hook()
		}
		if p.closedHook != nil {
			p.closedHook()
		}
	})
	return nil
}
func (p *Peer) Send(value any) error {
	b, err := marshal(value)
	if err != nil {
		return err
	}
	if len(b) == 0 || len(b) > maxIPCBytes {
		return errors.New("IPC message exceeds limit")
	}
	p.writeMu.Lock()
	defer p.writeMu.Unlock()
	if err := p.ctx.Err(); err != nil {
		return err
	}
	p.conn.SetWriteDeadline(time.Now().Add(15 * time.Second))
	var header [4]byte
	binary.NativeEndian.PutUint32(header[:], uint32(len(b)))
	if _, err := p.conn.Write(header[:]); err != nil {
		return err
	}
	_, err = p.conn.Write(b)
	return err
}
func (p *Peer) Notify(method string, params any) error {
	return p.Send(Object{"type": "rpc", "message": Object{"jsonrpc": "2.0", "method": method, "params": params}})
}
func (p *Peer) Call(ctx context.Context, method string, params any) (json.RawMessage, error) {
	requestID := id()
	reply := make(chan rpcReply, 1)
	p.mu.Lock()
	if len(p.pending) >= 64 {
		p.mu.Unlock()
		return nil, fail("RPC_OVERLOADED", "Too many outstanding RPC calls")
	}
	p.pending[requestID] = reply
	p.mu.Unlock()
	defer func() { p.mu.Lock(); delete(p.pending, requestID); p.mu.Unlock() }()
	if err := p.Send(Object{"type": "rpc", "message": Object{"jsonrpc": "2.0", "id": requestID, "method": method, "params": params}}); err != nil {
		return nil, err
	}
	select {
	case result := <-reply:
		return result.value, result.err
	case <-ctx.Done():
		go p.Notify("$/cancelRequest", Object{"id": requestID})
		return nil, ctx.Err()
	case <-p.ctx.Done():
		return nil, fail("RPC_DISCONNECTED", "RPC connection closed")
	}
}
func (p *Peer) read() {
	defer p.Close()
	for {
		var header [4]byte
		if _, err := io.ReadFull(p.conn, header[:]); err != nil {
			return
		}
		size := binary.NativeEndian.Uint32(header[:])
		if size == 0 || size > maxIPCBytes {
			return
		}
		b := make([]byte, size)
		if _, err := io.ReadFull(p.conn, b); err != nil {
			return
		}
		var frame Object
		if json.Unmarshal(b, &frame) != nil {
			return
		}
		if frame["type"] != "rpc" {
			if p.BrowserConnectionID() != "" || p.register == nil || p.register(p, frame) != nil {
				return
			}
			continue
		}
		if p.BrowserConnectionID() != "" {
			return
		} // Native Messaging authenticates only.
		var envelope rpcEnvelope
		if json.Unmarshal(b, &envelope) != nil || envelope.Message.JSONRPC != "2.0" {
			return
		}
		message := envelope.Message
		if message.Method == "" {
			if message.ID == "" || (message.Result == nil) == (message.Error == nil) {
				return
			}
			p.mu.Lock()
			pending := p.pending[message.ID]
			p.mu.Unlock()
			if pending != nil {
				reply := rpcReply{value: message.Result}
				if message.Error != nil {
					if message.Error.Data != nil {
						reply.err = message.Error.Data
					} else {
						reply.err = errors.New(message.Error.Message)
					}
				}
				select {
				case pending <- reply:
				default:
				}
			}
			continue
		}
		if message.ID == "" {
			if message.Method == "$/cancelRequest" {
				var input struct {
					ID string `json:"id"`
				}
				json.Unmarshal(message.Params, &input)
				p.mu.Lock()
				cancel := p.inbound[input.ID]
				p.mu.Unlock()
				if cancel != nil {
					cancel()
				}
			}
			continue
		}
		p.mu.Lock()
		if len(p.inbound) >= 64 || p.inbound[message.ID] != nil {
			p.mu.Unlock()
			if p.respond(message.ID, nil, fail("RPC_OVERLOADED", "Too many outstanding requests")) != nil {
				return
			}
			continue
		}
		ctx, cancel := context.WithTimeout(p.ctx, 602*time.Second)
		p.inbound[message.ID] = cancel
		p.mu.Unlock()
		go func(message rpcMessage) {
			defer cancel()
			defer func() { p.mu.Lock(); delete(p.inbound, message.ID); p.mu.Unlock() }()
			var result any
			var err error
			if p.handler == nil {
				err = fail("METHOD_NOT_FOUND", "RPC handler is unavailable")
			} else {
				result, err = p.handler(ctx, message.Method, message.Params, p)
			}
			if p.respond(message.ID, result, err) != nil {
				p.Close()
			} else if err == nil && p.afterResponse != nil {
				p.afterResponse(message.Method)
			}
		}(message)
	}
}
func (p *Peer) respond(id string, result any, err error) error {
	message := Object{"jsonrpc": "2.0", "id": id, "result": result}
	if err != nil {
		failure := errorValue(err)
		code := failure.RPCCode
		if code == 0 {
			code = -32000
		}
		message = Object{"jsonrpc": "2.0", "id": id, "error": rpcError{Code: code, Message: failure.Message, Data: failure}}
	}
	return p.Send(Object{"type": "rpc", "message": message})
}
func Call(ctx context.Context, endpoint, method string, params any) (json.RawMessage, error) {
	conn, err := dialEndpoint(endpoint)
	if err != nil {
		return nil, err
	}
	peer := newPeer(conn)
	go peer.read()
	defer peer.Close()
	return peer.Call(ctx, method, params)
}

func (p *Peer) BrowserConnectionID() string { p.mu.Lock(); defer p.mu.Unlock(); return p.connectionID }
