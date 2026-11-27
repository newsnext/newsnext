package app

import (
	"context"
	"errors"
	"fmt"
	daemonruntime "newsnext/server/runtime"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"newsnext/desktop/internal/control"
)

func testDesktopEndpoint() string {
	name := fmt.Sprintf("newsnext-native-%d-%x", os.Getpid(), time.Now().UnixNano())
	if runtime.GOOS == "windows" {
		return `\\.\pipe\` + name
	}
	return filepath.Join("/tmp", name)
}

func recoveryApp(t *testing.T) *desktopApp {
	t.Helper()
	root := t.TempDir()
	resources := testResources(t, "claimed")
	a := newRecoveryApp(t, root, resources)
	appMain(a.startBackend)
	waitBackendState(t, a, "ready")
	return a
}

func newRecoveryApp(t *testing.T, root, resources string) *desktopApp {
	t.Helper()
	t.Setenv("NEWSNEXT_BACKEND_TEST_ROOT", root)
	cleanupServer(t, root)
	instance, err := claimDesktop(root)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	a := &desktopApp{ctx: ctx, cancel: cancel, root: root, resources: resources, instance: instance, zoom: 1, state: "closed", started: make(chan struct{})}
	close(a.started)
	t.Cleanup(func() {
		appMain(func() { a.shutdown() })
		select {
		case <-a.shutdownDone:
		case <-time.After(5 * time.Second):
			t.Error("recovery shutdown did not finish")
		}
	})
	return a
}

func waitBackendState(t *testing.T, a *desktopApp, expected string) {
	t.Helper()
	// Graceful HTTP shutdown may wait five seconds for newly opened connections.
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		var state, message string
		appMain(func() { state, message = a.backendState, a.backendError })
		if state == expected {
			return
		}
		_ = message
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("backend never became %s", expected)
}

func crashBackend(t *testing.T, a *desktopApp) *backend {
	t.Helper()
	var b *backend
	appMain(func() { b = a.backend })
	process, err := os.FindProcess(a.connection.PID)
	if err != nil {
		t.Fatal(err)
	}
	if err := process.Kill(); err != nil {
		t.Fatal(err)
	}
	waitBackendState(t, a, "failed")
	return b
}

func TestTrayRestartReplacesHealthyServerAndCoalescesClicks(t *testing.T) {
	a := recoveryApp(t)
	var previous *backend
	var connection control.Connection
	appMain(func() {
		previous, connection = a.backend, a.connection
		restart := a.serverMenuItem().Submenu[0]
		if restart.Disabled {
			t.Fatal("healthy server has no restart action")
		}
		restart.Click(nil, nil)
		busy := a.serverMenuItem().Submenu[0]
		if a.backendState != "restarting" || !busy.Disabled {
			t.Fatal("server restart did not disable its menu action")
		}
		// Even a second dispatched click must share the same replacement.
		replacement := a.backend
		restart.Click(nil, nil)
		if a.backend != replacement {
			t.Fatal("repeated tray clicks launched multiple replacements")
		}
	})
	waitBackendState(t, a, "ready")
	appMain(func() {
		restart := a.serverMenuItem().Submenu[0]
		if restart.Disabled || a.connection.PID == connection.PID || a.connection.Token == connection.Token {
			t.Error("tray restart did not replace the running Go server process and session")
		}
		if a.status().PID != os.Getpid() {
			t.Error("tray restart replaced the native owner")
		}
	})
	select {
	case <-previous.done:
	default:
		t.Fatal("new server started before the old process drained")
	}
	if _, err := os.Stat(daemonruntime.PausePath(a.root)); !os.IsNotExist(err) {
		t.Fatal("server restart paused automatic App startup", err)
	}
}

func TestTrayRestartReplacesAnIncompatibleServer(t *testing.T) {
	root := t.TempDir()
	resources := testResources(t, "claimed")
	a := newRecoveryApp(t, root, resources)
	if err := os.MkdirAll(filepath.Dir(daemonruntime.InfoPath(root)), 0700); err != nil {
		t.Fatal(err)
	}
	executable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	old := exec.Command(executable, "--config-dir", root, "--runtime-directory", resources)
	old.Env = append(os.Environ(), "NEWSNEXT_BACKEND_TEST_LEGACY=1")
	if err := old.Start(); err != nil {
		t.Fatal(err)
	}
	exited := make(chan error, 1)
	go func() { exited <- old.Wait() }()
	defer old.Process.Kill()

	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	ticker := time.NewTicker(10 * time.Millisecond)
	defer ticker.Stop()
	waitForMismatch := func() {
		t.Helper()
		for {
			conn, info, err := daemonruntime.Connect(ctx, root, nil)
			if conn != nil {
				conn.Close()
			}
			if errors.Is(err, daemonruntime.ErrProtocol) && info.PID == old.Process.Pid {
				return
			}
			select {
			case <-ticker.C:
			case <-ctx.Done():
				t.Fatalf("Expected the old server to reject a business connection: %v", err)
			}
		}
	}
	waitForMismatch()
	if _, _, err := daemonruntime.Ensure(ctx, daemonruntime.LaunchOptions{
		Root: root, Resources: filepath.Join(resources, "missing"), Restart: true, Start: true,
	}, nil); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("Expected invalid replacement resources: %v", err)
	}
	waitForMismatch()

	appMain(a.startBackend)
	waitBackendState(t, a, "failed")
	appMain(func() { a.serverMenuItem().Submenu[0].Click(nil, nil) })
	waitBackendState(t, a, "ready")
	appMain(func() {
		if a.connection.PID == old.Process.Pid {
			t.Error("Tray restart kept the incompatible server")
		}
	})
	select {
	case err := <-exited:
		if err != nil {
			t.Fatal(err)
		}
	case <-ctx.Done():
		t.Fatal("The incompatible server did not shut down")
	}
}

func TestNativeOwnerSurvivesBackendCrashAndCoalescesRetries(t *testing.T) {
	a := recoveryApp(t)
	var connection control.Connection
	appMain(func() { connection = a.connection })
	old := crashBackend(t, a)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	status, err := desktopCall(ctx, connection.Endpoint+".desktop", "status", nil)
	if err != nil || status.PID != os.Getpid() || status.BackendState != "failed" || status.DaemonPID != 0 || status.BackendError == "" {
		t.Fatalf("native control did not survive the server: %+v, %v", status, err)
	}
	if _, err := desktopCall(ctx, connection.Endpoint+".desktop", "background", nil); err == nil || !strings.Contains(err.Error(), "newsnext start") {
		t.Fatal("background startup silently retried a failed backend", err)
	}
	appMain(func() {
		if a.backend != old {
			t.Error("background request spawned a replacement backend")
		}
	})
	var callers sync.WaitGroup
	results := make(chan *control.Status, 3)
	errors := make(chan error, 3)
	for range 3 {
		callers.Go(func() {
			var ready <-chan struct{}
			appMain(func() { a.startBackend(); ready = a.ready })
			select {
			case <-ready:
			case <-ctx.Done():
				errors <- ctx.Err()
				return
			}
			var status *control.Status
			appMain(func() { status = a.status() })
			results <- status
			errors <- nil
		})
	}
	callers.Wait()
	close(results)
	close(errors)
	for err := range errors {
		if err != nil {
			t.Fatal(err)
		}
	}
	var pid int
	for status := range results {
		if pid != 0 && pid != status.DaemonPID {
			t.Fatal("concurrent retry spawned multiple backends")
		}
		pid = status.DaemonPID
		if status.PID != os.Getpid() || status.BackendState != "ready" || status.BackendError != "" || pid == connection.PID {
			t.Fatalf("invalid recovered status: %+v", status)
		}
	}
	var token string
	appMain(func() { token = a.connection.Token })
	if token == connection.Token || token == "" {
		t.Fatal("recovery reused the crashed server's desktop session")
	}
	a.control(old, connection)
	appMain(func() {
		if a.connection.Token != token {
			t.Error("retired server replaced the recovered connection")
		}
	})
	select {
	case <-old.done:
	default:
		t.Fatal("recovery overlapped the retired server")
	}
}

func TestServerStopKeepsNativeOwnerAndReconnects(t *testing.T) {
	a := recoveryApp(t)
	owner := a.instance
	var initial control.Connection
	appMain(func() { initial = a.connection })
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	c, _, err := daemonruntime.Connect(ctx, a.root, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := c.Call(ctx, "server.shutdown", map[string]any{}, nil); err != nil {
		t.Fatal(err)
	}
	c.Close()
	waitBackendState(t, a, "failed")
	c, info, err := daemonruntime.Ensure(ctx, daemonruntime.LaunchOptions{Root: a.root, Resources: a.resources, Start: true}, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	waitBackendState(t, a, "ready")
	appMain(func() {
		if a.instance != owner || a.connection.PID != info.PID || a.connection.Token == initial.Token || a.quitting {
			t.Error("server replacement changed native owner or failed to renew session")
		}
	})
}
