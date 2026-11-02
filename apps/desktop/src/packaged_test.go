package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"newsnext/desktop/src/internal/protocol"
)

// Run by verify:build against the shipped Go CLI and Bun runtime, without App.Run.
func TestPackagedBackendRecovery(t *testing.T) {
	resources := os.Getenv("NEWSNEXT_DESKTOP_TEST_RESOURCES")
	if resources == "" {
		t.Skip("requires the isolated desktop verification bundle")
	}
	root, endpoint := t.TempDir(), testDesktopEndpoint()
	t.Setenv("NEWSNEXT_CONFIG_DIR", root)
	t.Setenv("NEWSNEXT_DESKTOP_DATABASE", filepath.Join(root, "newsnext.history.db"))
	t.Setenv("NEWSNEXT_DESKTOP_ENDPOINT", endpoint)
	t.Setenv("NEWSNEXT_WEB_PORT", "0")
	t.Setenv("NEWSNEXT_WEB_HOST", "127.0.0.1")
	instance, err := claimDesktop(root)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	a := &desktopApp{ctx: ctx, cancel: cancel, root: root, resources: resources, instance: instance, state: "closed", zoom: 1, started: make(chan struct{})}
	close(a.started)
	t.Cleanup(func() {
		appMain(func() { a.shutdown(false) })
		select {
		case <-a.shutdownDone:
		case <-time.After(10 * time.Second):
			t.Error("packaged backend cleanup timed out")
		}
	})
	appMain(a.startBackend)
	waitBackendState(t, a, "ready")
	contender, err := claimDesktop(root)
	if err != nil {
		t.Fatal(err)
	}
	defer contender.close()
	if owned, err := contender.attach(ctx, endpoint, true, nil); err != nil || owned {
		t.Fatal("secondary launch did not forward to the packaged native owner", err)
	}
	var initial protocol.Connection
	var previousProcess *backend
	appMain(func() {
		initial, previousProcess = a.connection, a.backend
		_, restart := a.serverMenuItems()
		restart.Click(nil, nil)
	})
	waitBackendState(t, a, "ready")
	appMain(func() {
		if a.connection.PID == initial.PID || a.connection.Token == initial.Token {
			t.Error("tray action did not replace the packaged Bun process")
		}
	})
	if previousProcess.cmd.ProcessState == nil || !previousProcess.cmd.ProcessState.Exited() {
		t.Fatal("packaged Bun replacement did not drain the old process")
	}
	var previous protocol.Connection
	appMain(func() { previous, previousProcess = a.connection, a.backend })
	name := strings.TrimPrefix(strings.TrimPrefix(endpoint, "/tmp/"), `\\.\pipe\`)
	executable := "newsnext"
	if runtime.GOOS == "windows" {
		executable += ".exe"
	}
	cli := func(command string) []byte {
		t.Helper()
		request, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		child := exec.CommandContext(request, filepath.Join(resources, "bin", executable), command, "--config-dir", root, "--ipc-name", name)
		output, err := child.CombinedOutput()
		if err != nil {
			t.Fatalf("packaged CLI %s failed: %s, %v", command, output, err)
		}
		return output
	}
	output := cli("restart")
	var daemon struct {
		PID int `json:"pid"`
	}
	if json.Unmarshal(output, &daemon) != nil || daemon.PID == previous.PID {
		t.Fatalf("CLI did not replace the healthy child: %s", output)
	}
	appMain(func() {
		if a.connection.Token == previous.Token || a.connection.PID != daemon.PID {
			t.Error("healthy CLI restart did not rotate the desktop session")
		}
		previous = a.connection
	})
	if previousProcess.cmd.ProcessState == nil || !previousProcess.cmd.ProcessState.Exited() {
		t.Fatal("healthy CLI restart did not drain the old process")
	}
	crashBackend(t, a)
	output = cli("restart")
	if json.Unmarshal(output, &daemon) != nil || daemon.PID == previous.PID {
		t.Fatalf("CLI did not recover the failed child: %s", output)
	}
	var current protocol.Connection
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
	crashBackend(t, a)
	output = cli("stop")
	var stopped struct {
		Stopped bool `json:"stopped"`
	}
	if json.Unmarshal(output, &stopped) != nil || !stopped.Stopped {
		t.Fatalf("CLI did not stop a failed native owner: %s", output)
	}
	if _, err := os.Stat(desktopPausePath(root)); err != nil {
		t.Fatal("stopping a failed App did not pause automatic startup", err)
	}
}
