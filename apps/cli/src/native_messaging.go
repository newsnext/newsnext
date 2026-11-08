package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"sync"
	"time"

	"newsnext/cli/src/internal/contracts"
)

func nativeWrite(output io.Writer, payload any) error {
	return writeFrame(output, payload, 1024*1024)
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
func nativeHost(ctx context.Context, c configuration, input io.Reader, output io.Writer) error {
	var writing sync.Mutex
	send := func(value any) error {
		writing.Lock()
		defer writing.Unlock()
		return nativeWrite(output, value)
	}
	work := func() error {
		frame, err := readFrame(input, 1024*1024)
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
		startup, cancel := context.WithTimeout(ctx, 20*time.Second)
		defer cancel()
		if _, err := waitDaemon(startup, c); err != nil {
			return fmt.Errorf("NewsNext Server is unavailable: %w", err)
		}
		connection, err := dial(ctx, c.Endpoint)
		if err != nil {
			return err
		}
		defer connection.Close()
		stop := context.AfterFunc(ctx, func() { connection.Close() })
		defer stop()
		registration := map[string]any{"type": "register", "protocolVersion": hello.ProtocolVersion, "browser": hello.Browser}
		if err := writeFrame(connection, registration, maxFrame); err != nil {
			return err
		}
		incoming := make(chan error, 1)
		outgoing := make(chan error, 1)
		go func() {
			_, err := readFrame(input, 1024*1024)
			if err == nil {
				err = errors.New("Native Messaging is authentication-only")
			}
			incoming <- err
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
		_ = send(map[string]any{"type": "error", "code": info["code"], "message": info["message"]})
	}
	return nil
}
