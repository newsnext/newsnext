package app

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	daemonclient "newsnext/server/client"
	daemonprotocol "newsnext/server/protocol"
	daemonruntime "newsnext/server/runtime"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
	"github.com/egoist/mygo"
	"newsnext/desktop/internal/control"
)

// Run by verify:desktop against the shipped Go CLI and Go server, without App.Run.
func TestPackagedBackendRecovery(t *testing.T) {
	resources := os.Getenv("NEWSNEXT_DESKTOP_TEST_RESOURCES")
	if resources == "" {
		t.Skip("requires the isolated desktop verification bundle")
	}
	root := t.TempDir()
	t.Setenv("NEWSNEXT_CONFIG_DIR", root)
	t.Setenv("NEWSNEXT_DESKTOP_DATABASE", filepath.Join(root, "data", "newsnext.history.db"))
	t.Setenv("NEWSNEXT_DESKTOP_ENDPOINT", "")
	if err := os.Unsetenv("NEWSNEXT_DESKTOP_ENDPOINT"); err != nil {
		t.Fatal(err)
	}
	t.Setenv("NEWSNEXT_WEB_PORT", "0")
	t.Setenv("NEWSNEXT_WEB_HOST", "127.0.0.1")
	cleanupServer(t, root)
	instance, err := claimDesktop(root)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	a := &desktopApp{ctx: ctx, cancel: cancel, root: root, resources: resources, instance: instance, state: "closed", zoom: 1, started: make(chan struct{})}
	close(a.started)
	t.Cleanup(func() {
		appMain(func() { a.shutdown() })
		select {
		case <-a.shutdownDone:
		case <-time.After(10 * time.Second):
			t.Error("packaged backend cleanup timed out")
		}
	})
	appMain(a.startBackend)
	waitBackendState(t, a, "ready")
	var endpoint string
	appMain(func() { endpoint = a.connection.Endpoint })
	contender, err := claimDesktop(root)
	if err != nil {
		t.Fatal(err)
	}
	defer contender.close()
	if owned, err := contender.attach(ctx, endpoint, true, nil, nil); err != nil || owned {
		t.Fatal("secondary launch did not forward to the packaged native owner", err)
	}
	var initial control.Connection
	var previousProcess *backend
	appMain(func() {
		initial, previousProcess = a.connection, a.backend
	})
	page := httptest.NewRecorder()
	mygo.FileServer(os.DirFS(filepath.Join(resources, "app", "daemon", "web"))).ServeHTTP(page, httptest.NewRequest(http.MethodGet, initial.Frontend, nil))
	if page.Code != http.StatusOK || !strings.Contains(page.Body.String(), `id="root"`) {
		t.Fatalf("packaged frontend %s must directly serve the application page, got HTTP %d with Location %q", initial.Frontend, page.Code, page.Header().Get("Location"))
	}
	appMain(func() {
		restart := a.serverMenuItem().Submenu[0]
		restart.Click(nil, nil)
	})
	waitBackendState(t, a, "ready")
	appMain(func() {
		if a.connection.PID == initial.PID || a.connection.Token == initial.Token {
			t.Error("tray action did not replace the packaged Go server process")
		}
	})
	select {
	case <-previousProcess.done:
	default:
		t.Fatal("packaged server replacement did not drain the old process")
	}
	var previous control.Connection
	appMain(func() { previous, previousProcess = a.connection, a.backend })
	executable := "newsnext"
	if runtime.GOOS == "windows" {
		executable += ".exe"
	}
	cli := func(args ...string) []byte {
		t.Helper()
		request, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		child := exec.CommandContext(request, filepath.Join(resources, "bin", executable), args...)
		output, err := child.CombinedOutput()
		if err != nil {
			t.Fatalf("packaged CLI %v failed: %s, %v", args, output, err)
		}
		return output
	}
	output := cli("restart")
	if !strings.Contains(string(output), "NewsNext Server is running") {
		t.Fatalf("CLI restart did not report success: %s", output)
	}
	var daemon struct {
		PID int `json:"pid"`
	}
	status := cli("status", "--json")
	waitBackendState(t, a, "ready")
	if json.Unmarshal(status, &daemon) != nil || daemon.PID == previous.PID {
		t.Fatalf("CLI did not replace the healthy child: %s", status)
	}
	appMain(func() {
		if a.connection.Token == previous.Token || a.connection.PID != daemon.PID {
			t.Error("healthy CLI restart did not rotate the desktop session")
		}
		previous = a.connection
	})
	select {
	case <-previousProcess.done:
	default:
		t.Fatal("healthy CLI restart did not drain the old process")
	}
	crashBackend(t, a)
	cli("restart")
	status = cli("status", "--json")
	waitBackendState(t, a, "ready")
	if json.Unmarshal(status, &daemon) != nil || daemon.PID == previous.PID {
		t.Fatalf("CLI did not recover the failed child: %s", status)
	}
	var current control.Connection
	appMain(func() { current = a.connection })
	if current.Token == previous.Token || current.PID != daemon.PID {
		t.Fatal("recovered desktop session did not rotate")
	}
	request := func(token string) int {
		t.Helper()
		request, err := http.NewRequest(http.MethodPost, current.Backend+"/api/rpc", bytes.NewBufferString(`{"method":"app.state"}`))
		if err != nil {
			t.Fatal(err)
		}
		request.Header.Set("Content-Type", "application/json")
		request.Header.Set("Origin", "mygo://localhost")
		request.Header.Set("X-NewsNext-Client", "web")
		request.Header.Set("Authorization", "Bearer "+token)
		response, err := (&http.Client{Timeout: 5 * time.Second}).Do(request)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		return response.StatusCode
	}
	if request(previous.Token) != http.StatusForbidden || request(current.Token) != http.StatusOK {
		t.Fatal("recovery accepted the retired session or rejected its replacement")
	}
	output = cli("stop")
	waitBackendState(t, a, "failed")
	if !strings.Contains(string(output), "NewsNext Server is stopped") {
		t.Fatalf("CLI did not stop a failed native owner: %s", output)
	}
	if _, err := os.Stat(daemonruntime.PausePath(root)); err != nil {
		t.Fatal("stopping a failed App did not pause automatic startup", err)
	}
}

func TestPackagedConcurrentServerLaunchAndClientUpdate(t *testing.T) {
	resources := os.Getenv("NEWSNEXT_DESKTOP_TEST_RESOURCES")
	if resources == "" {
		t.Skip("requires the isolated desktop verification bundle")
	}
	root := t.TempDir()
	t.Setenv("NEWSNEXT_WEB_PORT", "0")
	t.Setenv("NEWSNEXT_WEB_HOST", "127.0.0.1")
	t.Setenv("NEWSNEXT_DESKTOP_ENDPOINT", "")
	t.Setenv("NEWSNEXT_DESKTOP_DATABASE", "")
	cleanupServer(t, root)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	type result struct {
		client *daemonclient.Client
		info   daemonprotocol.Info
		err    error
	}
	results := make(chan result, 4)
	for range 4 {
		go func() {
			c, info, err := daemonruntime.Ensure(ctx, daemonruntime.LaunchOptions{Root: root, Resources: resources, Start: true}, nil)
			results <- result{c, info, err}
		}()
	}
	var initial daemonprotocol.Info
	for range 4 {
		r := <-results
		if r.err != nil {
			t.Fatal(r.err)
		}
		r.client.Close()
		if initial.PID != 0 && r.info.PID != initial.PID {
			t.Fatal("concurrent clients launched multiple servers")
		}
		initial = r.info
	}
	snapshots, err := filepath.Glob(filepath.Join(root, "runtime/server/snapshot-*"))
	if err != nil || len(snapshots) != 1 {
		t.Fatalf("launch candidates leaked: %v, %v", snapshots, err)
	}
	// Reopening a client must not read or install its daemon resources.
	c, info, err := daemonruntime.Ensure(ctx, daemonruntime.LaunchOptions{Root: root, Resources: filepath.Join(root, "unavailable-app"), Start: true}, nil)
	if err != nil {
		t.Fatal(err)
	}
	c.Close()
	if info.PID != initial.PID || info.Resources != initial.Resources {
		t.Fatal("client update replaced the server")
	}
	// Restart adopts a fresh runtime and retires the drained server's snapshot.
	c, info, err = daemonruntime.Ensure(ctx, daemonruntime.LaunchOptions{Root: root, Resources: resources, Start: true, Restart: true}, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	if info.PID == initial.PID || info.Resources == initial.Resources {
		t.Fatal("server restart did not adopt a new runtime")
	}
	if _, err := os.Stat(initial.Resources); !os.IsNotExist(err) {
		t.Fatal("retired server snapshot remained", err)
	}
}
