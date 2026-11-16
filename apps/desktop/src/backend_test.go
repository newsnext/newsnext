package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"newsnext/desktop/src/internal/protocol"
)

// A real helper process exercises EOF, cancellation and process ownership without a GUI.
func TestMain(m *testing.M) {
	if mode := os.Getenv("NEWSNEXT_BACKEND_TEST_CHILD"); mode != "" {
		encoder := json.NewEncoder(os.Stdout)
		connection := protocol.Connection{Backend: "http://127.0.0.1:7332", PID: os.Getpid()}
		scanner := bufio.NewScanner(os.Stdin)
		if mode == "claimed" {
			connection.Root, connection.Endpoint = os.Getenv("NEWSNEXT_BACKEND_TEST_ROOT"), os.Getenv("NEWSNEXT_BACKEND_TEST_ENDPOINT")
			connection.Token = fmt.Sprint(os.Getpid())
			_ = encoder.Encode(protocol.Message{Kind: "request", ID: 1, Method: "claim", Connection: &connection})
			if !scanner.Scan() {
				os.Exit(2)
			}
			var response protocol.Message
			if json.Unmarshal(scanner.Bytes(), &response) != nil || !response.Owned {
				os.Exit(2)
			}
		}
		if mode == "oversize" {
			fmt.Fprint(os.Stdout, strings.Repeat("x", maxControlBytes+1))
		}
		if mode == "ready" || mode == "claimed" {
			_ = encoder.Encode(protocol.Message{Kind: "ready", Connection: &connection})
		}
		for scanner.Scan() {
			var message protocol.Message
			if json.Unmarshal(scanner.Bytes(), &message) != nil {
				os.Exit(2)
			}
			response := protocol.Message{Kind: "response", ID: message.ID, Connection: &connection}
			if message.Method != "connect" && message.Method != "quit" {
				response.Error = "Unknown method"
			}
			_ = encoder.Encode(response)
			if message.Method == "quit" {
				os.Exit(0)
			}
		}
		os.Exit(0)
	}
	// Headless recovery tests serialize native callbacks without starting a GUI.
	var mainThread sync.Mutex
	appMain = func(fn func()) { mainThread.Lock(); defer mainThread.Unlock(); fn() }
	quitApp = func() {}
	applyAppIcon = func(_ *desktopApp, _ []byte) error { return nil }
	keepBackgroundRunning = func(string) func() { return func() {} }
	os.Exit(m.Run())
}

func testResources(t *testing.T, mode string) string {
	t.Helper()
	t.Setenv("NEWSNEXT_BACKEND_TEST_CHILD", mode)
	resources := t.TempDir()
	binary := "newsnext-server"
	if runtime.GOOS == "windows" {
		binary += ".exe"
	}
	dir := filepath.Join(resources, "bin")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	executable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	// Copy instead of symlinking: Windows doesn't grant symlink creation by default.
	data, err := os.ReadFile(executable)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, binary), data, 0o700); err != nil {
		t.Fatal(err)
	}
	return resources
}

func TestBackendLifecycle(t *testing.T) {
	resources := testResources(t, "ready")
	b := newBackend(func(protocol.Message) {})
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	connection, err := b.start(ctx, resources)
	if err != nil {
		t.Fatal(err)
	}
	defer b.close(false)
	if connection.PID == os.Getpid() || connection.PID != b.cmd.Process.Pid {
		t.Fatal("backend must own a separate process")
	}
	if _, err := b.call(ctx, protocol.Message{Method: "connect"}); err != nil {
		t.Fatal(err)
	}
	if _, err := b.call(ctx, protocol.Message{Method: "unknown"}); err == nil {
		t.Fatal("backend errors must reach the caller")
	}
	b.stdin.Close()
	select {
	case <-b.done:
	case <-ctx.Done():
		t.Fatal("parent EOF did not stop the child")
	}
}

func TestStartupCancellation(t *testing.T) {
	resources := testResources(t, "waiting")
	b := newBackend(func(protocol.Message) {})
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	_, err := b.start(ctx, resources)
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected cancellation, got %v", err)
	}
	b.close(false)
	select {
	case <-b.done:
	default:
		t.Fatal("canceled startup left its child alive")
	}
}

func TestRejectsOversizedControlFrame(t *testing.T) {
	resources := testResources(t, "oversize")
	b := newBackend(func(protocol.Message) {})
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if _, err := b.start(ctx, resources); err == nil {
		t.Fatal("oversized control frame was accepted")
	}
	b.close(false)
	select {
	case <-b.done:
	default:
		t.Fatal("malformed child was not cleaned up")
	}
}

func TestNavigationBoundary(t *testing.T) {
	for _, value := range []string{"mygo://localhost/", "mygo://localhost/#/board/main"} {
		if !allowedNavigation(value) {
			t.Errorf("app page blocked: %s", value)
		}
	}
	for _, value := range []string{"https://example.com", "mygo://localhost/index.html", "mygo://other/", "mygo://localhost/widgets/user/index.html", "file:///tmp/index.html", "mygo://user@localhost/"} {
		if allowedNavigation(value) {
			t.Errorf("untrusted page allowed: %s", value)
		}
	}
	for _, value := range []string{"http://127.0.0.1:2333/", "http://localhost:2333/", "https://localhost/"} {
		if allowedNavigation(value) {
			t.Errorf("HTTP page trusted as a native application page: %s", value)
		}
	}
	if allowedNavigation("http://mygo.localhost/") != (runtime.GOOS == "windows") {
		t.Fatal("Windows WebView origin mapping did not match the current platform")
	}
	if len((&desktopApp{}).applicationPageOptions().TrustedOrigins) != 0 {
		t.Fatal("application page must not trust external HTTP origins")
	}
}
