//go:build !windows

package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gofrs/flock"
)

// The fake App is a separate process speaking the real framing protocol; no GUI runs.
func TestMain(m *testing.M) {
	if os.Getenv("NEWSNEXT_TEST_APP") == "1" {
		root := os.Getenv("NEWSNEXT_CONFIG_DIR")
		endpoint := os.Getenv("NEWSNEXT_DESKTOP_ENDPOINT")
		directory := filepath.Join(root, "runtime")
		if err := os.MkdirAll(directory, 0700); err != nil {
			os.Exit(2)
		}
		lock := flock.New(filepath.Join(directory, "shell.lock"))
		locked, err := lock.TryLock()
		if err != nil {
			os.Exit(2)
		}
		if !locked {
			os.Exit(0)
		}
		marker, err := os.OpenFile(filepath.Join(root, "launched"), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if err != nil {
			os.Exit(2)
		}
		fmt.Fprint(marker, os.Getpid())
		marker.Close()
		time.Sleep(80 * time.Millisecond)
		daemon, err := net.Listen("unix", endpoint)
		if err != nil {
			os.Exit(3)
		}
		desktop, err := net.Listen("unix", endpoint+".desktop")
		if err != nil {
			os.Exit(4)
		}
		serve := func(listener net.Listener) {
			for {
				connection, err := listener.Accept()
				if err != nil {
					return
				}
				go func() {
					defer connection.Close()
					data, err := readFrame(connection, maxFrame)
					if err != nil {
						return
					}
					var request envelope
					if json.Unmarshal(data, &request) != nil {
						return
					}
					result, _ := encode(map[string]any{"pid": os.Getpid(), "backend": "http://127.0.0.1:1", "trayVisible": true, "resources": os.Getenv("NEWSNEXT_TEST_RESOURCES")})
					_ = writeFrame(connection, envelope{Type: "rpc", Message: rpcMessage{JSONRPC: "2.0", ID: request.Message.ID, Result: result}}, maxFrame)
					if request.Message.Method == "stop" {
						daemon.Close()
						desktop.Close()
						os.Remove(endpoint)
						os.Remove(endpoint + ".desktop")
						os.Exit(0)
					}
				}()
			}
		}
		go serve(daemon)
		serve(desktop)
		os.Exit(0)
	}
	os.Exit(m.Run())
}
func TestConcurrentDesktopLaunch(t *testing.T) {
	t.Setenv("NEWSNEXT_TEST_APP", "1")
	root := t.TempDir()
	resources := filepath.Join(root, "Resources")
	if err := os.Mkdir(resources, 0o700); err != nil {
		t.Fatal(err)
	}
	executable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(executable)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(resources, "fake-app"), data, 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("NEWSNEXT_TEST_RESOURCES", resources)
	if err := os.WriteFile(filepath.Join(resources, "build.json"), []byte(`{"framework":"mygo","production":false,"launcher":"fake-app"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(resources, "bin"), 0o700); err != nil {
		t.Fatal(err)
	}
	native := filepath.Join(resources, "bin", nativeHostExecutable())
	if err := os.WriteFile(native, []byte("native App client"), 0o755); err != nil {
		t.Fatal(err)
	}
	ipcName := "newsnext-go-launch-" + newID()
	c := configuration{Root: root, Database: filepath.Join(root, "db"), IPCName: ipcName, Endpoint: "/tmp/" + ipcName, Resources: resources, Logs: filepath.Join(root, "logs"), Build: buildManifest{Framework: "mygo", Launcher: "fake-app"}}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	defer func() {
		stop, done := context.WithTimeout(context.Background(), time.Second)
		defer done()
		_, _ = rpc(stop, c.Endpoint, "stop", map[string]any{}, nil)
	}()
	var group sync.WaitGroup
	failures := make(chan error, 8)
	for i := 0; i < 8; i++ {
		group.Go(func() { failures <- ensureDesktop(ctx, c, "background") })
	}
	group.Wait()
	close(failures)
	for err := range failures {
		if err != nil {
			t.Fatal(err)
		}
	}
	result, err := waitDaemon(ctx, c)
	if err != nil {
		t.Fatal(err)
	}
	var status struct {
		PID int `json:"pid"`
	}
	if err := json.Unmarshal(result, &status); err != nil {
		t.Fatal(err)
	}
	manifests := filepath.Join(root, "manifests")
	if err := os.Mkdir(manifests, 0o700); err != nil {
		t.Fatal(err)
	}
	t.Chdir(manifests)
	args, err := parseArguments([]string{"install-native-host", "--current-dir", "chromium-based"})
	if err != nil {
		t.Fatal(err)
	}
	registration := c
	registration.Resources = ""
	installed, err := installNative(registration, args)
	if err != nil {
		t.Fatal(err)
	}
	launcher := installed["launcher"].(string)
	if launcher != native {
		t.Fatalf("source CLI did not register the running App's bundled host: %s", launcher)
	}
	if _, err := os.Stat(filepath.Join(root, "runtime", "native-host")); !os.IsNotExist(err) {
		t.Fatalf("registration created a configuration-directory launcher: %v", err)
	}
	marker, err := os.ReadFile(filepath.Join(root, "launched"))
	if err != nil || string(marker) != fmt.Sprint(status.PID) {
		t.Fatal("launch ownership did not match", err)
	}
	files, err := os.ReadDir(filepath.Join(root, "runtime"))
	if err != nil || len(files) != 1 || files[0].Name() != "shell.lock" {
		t.Fatal("startup created auxiliary runtime files", err)
	}
	for _, command := range []string{"start", "restart", "install-native-host", "stop", "stop"} {
		argv := []string{command}
		if command == "install-native-host" {
			argv = append(argv, "--current-dir", "chromium-based")
		}
		args, err := parseArguments(argv)
		if err != nil {
			t.Fatal(err)
		}
		var output, diagnostics bytes.Buffer
		code, err := run(ctx, args, c, strings.NewReader(""), &output, &diagnostics)
		if err != nil || code != 0 || diagnostics.Len() != 0 || output.Len() == 0 || json.Valid(output.Bytes()) || output.Len() > 4096 {
			t.Fatalf("%s output: code=%d stdout=%s stderr=%s error=%v", command, code, &output, &diagnostics, err)
		}
		if command == "stop" && !strings.Contains(output.String(), "NewsNext Server is stopped") {
			t.Fatalf("inconsistent stop result: %s", &output)
		}
	}
}
func TestPausedAppDoesNotLaunch(t *testing.T) {
	root := t.TempDir()
	path := filepath.Join(root, "runtime", "desktop")
	if err := os.MkdirAll(path, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(path, "paused"), []byte("paused"), 0o600); err != nil {
		t.Fatal(err)
	}
	c := configuration{Root: root, Endpoint: "/tmp/newsnext-go-paused-" + newID(), Resources: root, Build: buildManifest{Framework: "mygo", Launcher: "missing"}}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	err := ensureDesktop(ctx, c, "background")
	if err == nil || errorInfo(err)["code"] != "DESKTOP_PAUSED" {
		t.Fatal("explicit stop did not suppress startup", err)
	}
}

func TestAppIdentityCannotChangeAtLaunch(t *testing.T) {
	root := t.TempDir()
	c := configuration{Root: root, Endpoint: "/tmp/newsnext-go-identity-" + newID(), Resources: root, Build: buildManifest{Framework: "mygo", Production: true, Launcher: "missing"}}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if err := ensureDesktop(ctx, c, "open"); err == nil || !strings.Contains(err.Error(), "matching the requested") {
		t.Fatalf("an App must not launch under the other runtime identity: %v", err)
	}
	if _, err := os.Stat(filepath.Join(root, "runtime")); !os.IsNotExist(err) {
		t.Fatalf("a rejected identity created runtime files: %v", err)
	}
}
