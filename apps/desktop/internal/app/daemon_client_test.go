package app

import (
	"context"
	"encoding/binary"
	"fmt"
	"io"
	"net"
	"newsnext/desktop/internal/control"
	daemonprotocol "newsnext/server/protocol"
	daemonruntime "newsnext/server/runtime"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
)

// This helper implements only the local lifecycle protocol, without GUI or app data.
func TestMain(m *testing.M) {
	if os.Getenv("NEWSNEXT_BACKEND_TEST_CHILD") != "" {
		runLifecycleHelper()
		return
	}
	var mainThread sync.Mutex
	appMain = func(fn func()) { mainThread.Lock(); defer mainThread.Unlock(); fn() }
	quitApp = func() {}
	applyAppIcon = func(_ *desktopApp, _ []byte) error { return nil }
	applySettingsAppearance = func(settingsSnapshot) {}
	keepBackgroundRunning = func(string) func() { return func() {} }
	os.Exit(m.Run())
}
func runLifecycleHelper() {
	args := map[string]string{}
	for i := 1; i+1 < len(os.Args); i++ {
		if os.Args[i][0] == '-' && os.Args[i+1][0] != '-' {
			args[os.Args[i]] = os.Args[i+1]
		}
	}
	root := args["--config-dir"]
	endpoint := os.Getenv("NEWSNEXT_BACKEND_TEST_ENDPOINT")
	listener, err := listenDesktop(endpoint)
	if err != nil {
		panic(err)
	}
	info := daemonprotocol.Info{Version: daemonprotocol.ProtocolVersion, Root: root, Endpoint: endpoint, Resources: args["--runtime-directory"], PID: os.Getpid()}
	if os.Getenv("NEWSNEXT_BACKEND_TEST_LEGACY") == "1" {
		info.Version++
	}
	body, _ := json.Marshal(info)
	if err := os.WriteFile(daemonruntime.InfoPath(root), body, 0600); err != nil {
		panic(err)
	}
	var count int
	for {
		conn, err := listener.Accept()
		if err != nil {
			return
		}
		count++
		go func(conn net.Conn, id int) {
			defer conn.Close()
			connection := control.Connection{Backend: "http://127.0.0.1:1", PID: os.Getpid(), Root: root, Endpoint: endpoint, Frontend: "mygo://localhost/", Token: fmt.Sprintf("%d-%d", os.Getpid(), id)}
			for {
				var header [4]byte
				if _, err := io.ReadFull(conn, header[:]); err != nil {
					return
				}
				length := binary.NativeEndian.Uint32(header[:])
				if length > maxControlBytes {
					return
				}
				body := make([]byte, length)
				if _, err := io.ReadFull(conn, body); err != nil {
					return
				}
				var input struct {
					Message struct {
						ID     string `json:"id"`
						Method string `json:"method"`
					} `json:"message"`
				}
				if json.Unmarshal(body, &input) != nil {
					return
				}
				var result any = connection
				if input.Message.Method == "server.info" {
					result = info
				}
				body, _ = json.Marshal(map[string]any{"type": "rpc", "message": map[string]any{"jsonrpc": "2.0", "id": input.Message.ID, "result": result}})
				binary.NativeEndian.PutUint32(header[:], uint32(len(body)))
				conn.Write(append(header[:], body...))
				if input.Message.Method == "server.shutdown" || input.Message.Method == "stop" {
					os.Exit(0)
				}
			}
		}(conn, count)
	}
}
func testResources(t *testing.T, _ string) string {
	t.Helper()
	t.Setenv("NEWSNEXT_BACKEND_TEST_CHILD", "1")
	t.Setenv("NEWSNEXT_BACKEND_TEST_ENDPOINT", testDesktopEndpoint())
	resources := t.TempDir()
	binary := "newsnext-server"
	if runtime.GOOS == "windows" {
		binary += ".exe"
	}
	for _, dir := range []string{"bin", "app/daemon/web"} {
		if err := os.MkdirAll(filepath.Join(resources, dir), 0700); err != nil {
			t.Fatal(err)
		}
	}
	executable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(executable)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(resources, "bin", binary), data, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(resources, "build.json"), []byte(`{}`), 0600); err != nil {
		t.Fatal(err)
	}
	return resources
}
func cleanupServer(t *testing.T, root string) {
	t.Helper()
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		c, _, err := daemonruntime.Connect(ctx, root, nil)
		if err == nil {
			defer c.Close()
			c.Call(ctx, "server.shutdown", map[string]any{}, nil)
			select {
			case <-c.Done:
			case <-ctx.Done():
				t.Error("server cleanup timed out")
			}
		}
	})
}
func TestBackendClientDisconnectKeepsServer(t *testing.T) {
	resources := testResources(t, "ready")
	root := t.TempDir()
	cleanupServer(t, root)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	b := newBackend(nil)
	b.root = root
	initial, err := b.start(ctx, resources)
	if err != nil {
		t.Fatal(err)
	}
	b.close()
	<-b.done
	next := newBackend(nil)
	next.root = root
	current, err := next.start(ctx, resources)
	if err != nil {
		t.Fatal(err)
	}
	defer next.close()
	if current.PID != initial.PID || current.Token == initial.Token {
		t.Fatal("client restart must preserve server and renew its session")
	}
}
func TestStartupCancellation(t *testing.T) {
	b := newBackend(nil)
	b.root = t.TempDir()
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := b.start(ctx, testResources(t, "waiting")); err != context.Canceled {
		t.Fatalf("expected cancellation, got %v", err)
	}
	select {
	case <-b.done:
	default:
		t.Fatal("canceled startup stayed connected")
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
