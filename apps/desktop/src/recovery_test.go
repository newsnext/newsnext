package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/egoist/mygo"
	"newsnext/desktop/src/internal/protocol"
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
	t.Setenv("NEWSNEXT_BACKEND_TEST_ROOT", root)
	t.Setenv("NEWSNEXT_BACKEND_TEST_ENDPOINT", testDesktopEndpoint())
	instance, err := claimDesktop(root)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	a := &desktopApp{ctx: ctx, cancel: cancel, root: root, resources: resources, instance: instance, zoom: 1, state: "closed", started: make(chan struct{})}
	close(a.started)
	t.Cleanup(func() {
		appMain(func() { a.shutdown(false) })
		select {
		case <-a.shutdownDone:
		case <-time.After(5 * time.Second):
			t.Error("recovery shutdown did not finish")
		}
	})
	appMain(a.startBackend)
	waitBackendState(t, a, "ready")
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
		if state == "failed" && expected != "failed" {
			t.Fatalf("backend failed: %s", message)
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("backend never became %s", expected)
}

func crashBackend(t *testing.T, a *desktopApp) *backend {
	t.Helper()
	var b *backend
	appMain(func() { b = a.backend })
	if err := b.cmd.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	waitBackendState(t, a, "failed")
	return b
}

func TestTrayRestartReplacesHealthyServerAndCoalescesClicks(t *testing.T) {
	a := recoveryApp(t)
	var previous *backend
	var connection protocol.Connection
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
	if previous.cmd.ProcessState == nil || !previous.cmd.ProcessState.Exited() {
		t.Fatal("new server started before the old process drained")
	}
	if _, err := os.Stat(desktopPausePath(a.root)); !os.IsNotExist(err) {
		t.Fatal("server restart paused automatic App startup", err)
	}
}

func TestNativeOwnerSurvivesBackendCrashAndCoalescesRetries(t *testing.T) {
	a := recoveryApp(t)
	var connection protocol.Connection
	appMain(func() { connection = a.connection })
	old := crashBackend(t, a)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	status, err := desktopCall(ctx, connection.Endpoint+".desktop", "status", nil)
	if err != nil || status.PID != os.Getpid() || status.BackendState != "failed" || status.DaemonPID != 0 || status.BackendError == "" {
		t.Fatalf("native control did not survive its child: %+v, %v", status, err)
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
	results := make(chan *protocol.Status, 3)
	errors := make(chan error, 3)
	for range 3 {
		callers.Go(func() {
			status, err := desktopCall(ctx, connection.Endpoint+".desktop", "restart", nil)
			results <- status
			errors <- err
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
		t.Fatal("recovery reused the crashed child's desktop session")
	}
	a.control(old, protocol.Message{Kind: "connection", Connection: &connection})
	appMain(func() {
		if a.connection.Token != token {
			t.Error("retired child replaced the recovered connection")
		}
	})
	if old.cmd.ProcessState == nil {
		t.Fatal("recovery overlapped the retired child")
	}
}

func TestFailedRetryKeepsNativeOwnerAndCanRetryAgain(t *testing.T) {
	a := recoveryApp(t)
	old := crashBackend(t, a)
	binary := old.cmd.Path
	if err := os.Rename(binary, binary+".unavailable"); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	endpoint := os.Getenv("NEWSNEXT_BACKEND_TEST_ENDPOINT") + ".desktop"
	if _, err := desktopCall(ctx, endpoint, "restart", nil); err == nil {
		t.Fatal("missing runtime succeeded")
	}
	status, err := desktopCall(ctx, endpoint, "status", nil)
	if err != nil || status.BackendState != "failed" || status.BackendError == "" {
		t.Fatalf("failed retry lost the native owner: %+v, %v", status, err)
	}
	if err := os.Rename(binary+".unavailable", binary); err != nil {
		t.Fatal(err)
	}
	status, err = desktopCall(ctx, endpoint, "restart", nil)
	if err != nil || status.BackendState != "ready" || status.BackendError != "" {
		t.Fatalf("second retry failed: %+v, %v", status, err)
	}
}

func TestExplicitQuitAfterCrashStillPausesAutomaticStartup(t *testing.T) {
	a := recoveryApp(t)
	crashBackend(t, a)
	event := &mygo.QuitEvent{}
	appMain(func() { a.beforeQuit(event) })
	<-a.shutdownDone
	if event.DefaultPrevented() {
		t.Fatal("quit canceled update relaunch")
	}
	path := filepath.Join(a.root, "runtime", "desktop", "paused")
	if data, err := os.ReadFile(path); err != nil || !strings.Contains(string(data), "explicitly stopped") {
		t.Fatal("quitting after a crash did not pause automatic startup", err)
	}
	next, err := claimDesktop(a.root)
	if err != nil {
		t.Fatal(err)
	}
	defer next.close()
	if !next.owns() {
		t.Fatal("quit did not release native ownership")
	}
}
