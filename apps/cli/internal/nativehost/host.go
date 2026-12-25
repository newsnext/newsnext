package nativehost

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/MoeForge/moego/json"
	"newsnext/cli/internal/contracts"
	"newsnext/cli/internal/ipc"
	"newsnext/server/runtime/browser"
)

// Write emits a browser Native Messaging frame, including startup errors.
func Write(output io.Writer, payload any) error {
	return ipc.WriteFrame(output, payload, 1024*1024)
}

func parseHello(data []byte) (contracts.Hello, error) {
	var value contracts.Hello
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&value); err != nil {
		return value, &ipc.RemoteError{Message: "Invalid native protocol value: " + err.Error(), Data: map[string]any{"code": "INVALID_PARAMS"}}
	}
	if err := value.Validate(); err != nil {
		return value, &ipc.RemoteError{Message: "Invalid native protocol value: " + err.Error(), Data: map[string]any{"code": "INVALID_PARAMS"}}
	}
	return value, nil
}

// The app name is a display hint. The server resolves each installation to a saved connection.
func browserName(reported, parent string, custom []browser.Browser) string {
	family := reported
	if reported == "chrome" {
		family = browser.Chromium
	}
	app := parent
	if bundle, _, ok := strings.Cut(parent, ".app/Contents/"); ok {
		app = bundle + ".app"
	}
	// Compare applications rather than executable names. Different browsers
	// can ship an executable named chrome or firefox, even in the same family.
	if len(custom) != 0 && filepath.IsAbs(app) {
		parentInfo, _ := os.Stat(app)
		for _, b := range custom {
			if b.Family != family {
				continue
			}
			if b.App == app {
				return b.ID
			}
			if parentInfo != nil {
				if other, err := os.Stat(b.App); err == nil && os.SameFile(parentInfo, other) {
					return b.ID
				}
			}
		}
	}
	name := strings.ToLower(filepath.Base(app))
	name = strings.TrimSuffix(strings.TrimSuffix(name, ".exe"), ".app")
	// Opera GX on Windows can launch the host from Opera GX/<version>/opera.exe.
	if family == browser.Chromium && name == "opera" {
		dir := filepath.Dir(app)
		for range 2 {
			if b := browser.Identify(filepath.Base(dir)); b.ID == "opera-gx" {
				return b.ID
			}
			dir = filepath.Dir(dir)
		}
	}
	if b := browser.Identify(name); b.ID != "" && b.Family == family {
		return b.ID
	}
	return reported
}

// Run authenticates a browser against an existing daemon without launching services.
func Run(ctx context.Context, endpoint, root string, input io.Reader, output io.Writer) error {
	var writing sync.Mutex
	send := func(value any) error {
		writing.Lock()
		defer writing.Unlock()
		return Write(output, value)
	}
	work := func() error {
		frame, err := ipc.ReadFrame(input, 1024*1024)
		if err != nil {
			return err
		}
		hello, err := parseHello(frame)
		if err != nil {
			return err
		}
		if *hello.ProtocolVersion != contracts.Data.ProtocolVersion {
			return &ipc.RemoteError{Message: "Unsupported protocol version; reload the NewsNext browser extension and App", Data: map[string]any{"code": "PROTOCOL_INCOMPATIBLE"}}
		}
		custom, _ := browser.Load(root)
		*hello.Browser.Browser = browserName(*hello.Browser.Browser, parentPath(), custom)
		startup, cancel := context.WithTimeout(ctx, 20*time.Second)
		defer cancel()
		if _, err := ipc.Wait(startup, endpoint); err != nil {
			return fmt.Errorf("NewsNext Server is unavailable: %w", err)
		}
		connection, err := ipc.Dial(ctx, endpoint)
		if err != nil {
			return err
		}
		defer connection.Close()
		stop := context.AfterFunc(ctx, func() { connection.Close() })
		defer stop()
		registration := map[string]any{"type": "register", "protocolVersion": hello.ProtocolVersion, "browser": hello.Browser}
		if err := ipc.WriteFrame(connection, registration, ipc.MaxFrame); err != nil {
			return err
		}
		incoming := make(chan error, 1)
		outgoing := make(chan error, 1)
		go func() {
			_, err := ipc.ReadFrame(input, 1024*1024)
			if err == nil {
				err = errors.New("Native Messaging is authentication-only")
			}
			incoming <- err
		}()
		go func() {
			for {
				message, err := ipc.ReadFrame(connection, ipc.MaxFrame)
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
		case err = <-incoming:
		case err = <-outgoing:
		case <-ctx.Done():
			return ctx.Err()
		}
		if errors.Is(err, io.EOF) {
			return nil
		}
		return err
	}
	if err := work(); err != nil {
		info := ipc.ErrorInfo(err)
		return send(map[string]any{"type": "error", "code": info["code"], "message": info["message"]})
	}
	return nil
}
