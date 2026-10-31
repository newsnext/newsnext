package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"sync"
	"time"
	"unicode/utf8"

	"newsnext/cli/internal/contracts"
)

func nativeWrite(output io.Writer, payload any) error {
	var data []byte
	var err error
	if raw, ok := payload.(json.RawMessage); ok {
		data = raw
	} else {
		data, err = encode(payload)
		if err != nil {
			return err
		}
	}
	if len(data) <= 1024*1024 {
		return writeBytes(output, data, 1024*1024)
	}
	if len(data) > maxFrame {
		return errors.New("Native message exceeds size limit")
	}
	chunks := []string{}
	for start := 0; start < len(data); {
		end := min(len(data), start+256*1024)
		for end < len(data) && !utf8.RuneStart(data[end]) {
			end--
		}
		chunks = append(chunks, string(data[start:end]))
		start = end
	}
	transfer := newID()
	for index, chunk := range chunks {
		if err := writeFrame(output, map[string]any{"type": "chunk", "transferId": transfer, "index": index, "total": len(chunks), "data": chunk}, 1024*1024); err != nil {
			return err
		}
	}
	return nil
}
func parseHello(data []byte) (contracts.Hello, error) {
	var value contracts.Hello
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&value); err != nil {
		return value, &rpcError{Message: "Invalid native protocol value: " + err.Error(), Data: map[string]any{"code": "INVALID_PARAMS"}}
	}
	if err := value.Validate(); err != nil {
		return value, &rpcError{Message: "Invalid native protocol value: " + err.Error(), Data: map[string]any{"code": "INVALID_PARAMS"}}
	}
	return value, nil
}
func validateNativeRPC(data json.RawMessage) error {
	var value map[string]json.RawMessage
	if err := json.Unmarshal(data, &value); err != nil {
		return err
	}
	var tag string
	_ = json.Unmarshal(value["type"], &tag)
	if len(value) != 2 || tag != "rpc" || value["message"] == nil {
		return &rpcError{Message: "Expected native RPC message", Data: map[string]any{"code": "INVALID_PARAMS"}}
	}
	return nil
}
func nativeHost(ctx context.Context, c configuration, input io.Reader, output io.Writer) error {
	var writing sync.Mutex
	send := func(value any) error {
		writing.Lock()
		defer writing.Unlock()
		return nativeWrite(output, value)
	}
	work := func() error {
		frame, err := readFrame(input, maxFrame)
		if err != nil {
			return err
		}
		hello, err := parseHello(frame)
		if err != nil {
			return err
		}
		if *hello.ProtocolVersion != contracts.Data.ProtocolVersion {
			return &rpcError{Message: "Unsupported protocol version; reload the NewsNext browser extension and App", Data: map[string]any{"code": "PROTOCOL_INCOMPATIBLE"}}
		}
		if err := send(map[string]any{"type": "initializing", "protocolVersion": contracts.Data.ProtocolVersion, "daemonVersion": contracts.Data.Version, "pid": os.Getpid(), "progress": nil, "logs": []any{}}); err != nil {
			return err
		}
		startup, cancel := context.WithTimeout(ctx, 20*time.Second)
		defer cancel()
		if c.Production {
			if err := ensureApp(startup, c); err != nil {
				return err
			}
		} else if _, err := waitDaemon(startup, c); err != nil {
			return fmt.Errorf("NewsNext development backend is unavailable; run bun run dev from the app checkout: %w", err)
		}
		connection, err := dial(ctx, c.Endpoint)
		if err != nil {
			return err
		}
		defer connection.Close()
		stop := context.AfterFunc(ctx, func() { connection.Close() })
		defer stop()
		var registration map[string]json.RawMessage
		if err := json.Unmarshal(frame, &registration); err != nil {
			return err
		}
		registration["type"] = json.RawMessage(`"register"`)
		if err := writeFrame(connection, registration, maxFrame); err != nil {
			return err
		}
		incoming := make(chan error, 1)
		outgoing := make(chan error, 1)
		go func() {
			for {
				message, err := readFrame(input, maxFrame)
				if err != nil {
					incoming <- err
					return
				}
				if err := validateNativeRPC(message); err != nil {
					incoming <- err
					return
				}
				if err := writeBytes(connection, message, maxFrame); err != nil {
					incoming <- err
					return
				}
			}
		}()
		go func() {
			for {
				message, err := readFrame(connection, maxFrame)
				if err != nil {
					outgoing <- err
					return
				}
				if err := send(message); err != nil {
					outgoing <- err
					return
				}
			}
		}()
		select {
		case err := <-incoming:
			if errors.Is(err, io.EOF) {
				return nil
			}
			return err
		case err := <-outgoing:
			if errors.Is(err, io.EOF) {
				return nil
			}
			return err
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	if err := work(); err != nil {
		info := errorInfo(err)
		_ = send(map[string]any{"type": "error", "requestId": nil, "code": info["code"], "message": info["message"]})
	}
	return nil
}
