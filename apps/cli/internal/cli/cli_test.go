package cli

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
	"newsnext/cli/internal/contracts"
	"newsnext/cli/internal/ipc"
	daemonruntime "newsnext/server/runtime"
)

func TestStrictArguments(t *testing.T) {
	for _, argv := range [][]string{{"widget.create", "demo"}, {"--preset", "custom", "widget", "create", "demo"}, {"widget", "--preset", "custom", "create", "demo"}, {"log", "--pretty", "--follow"}, {"log", "--limit", "-1"}, {"log", "--limit", "501"}, {"status", "--input", "{}"}, {"widget", "validate", "--run"}, {"widget", "validate", "--param", "a=1"}, {"--typo", "status"}, {"widget", "--typo", "list"}, {"eval", "return 1", "ignored"}, {"widget", "create"}, {"widget", "create", "demo", "--preset", "invalid"}, {"native-host", "unused-origin"}, {"native-host", "--create"}, {"native-host", "--readonly"}, {"unknown"}, {"status", "--timeout", "NaN"}, {"install-native-host", "chrome", "--config-dir", "/custom"}, {"install-native-host", "chrome", "--db", "/custom/db"}, {"install-native-host", "chrome", "--ipc-name", "custom"}, {"install-native-host", "chrome", "--host-name", "app.newsnext.host.custom"}, {"doctor", "--host-name", "app.newsnext.host.custom"}} {
		if _, err := parseArguments(argv); err == nil {
			t.Errorf("accepted invalid command: %v", argv)
		}
	}
	a, err := parseArguments([]string{"--config-dir", "/tmp/example", "eval", "return 1", "--pretty"})
	if err != nil || a.Command != "eval" || a.Values["config-dir"] != "/tmp/example" || !a.Flags["pretty"] || !reflect.DeepEqual(a.Positionals, []string{"return 1"}) {
		t.Fatalf("lost command arguments: %+v %v", a, err)
	}
	nested, err := parseArguments([]string{"widget", "--config-dir", "/tmp/nested", "create", "demo"})
	if err != nil || nested.Command != "widget.create" || nested.Values["config-dir"] != "/tmp/nested" {
		t.Fatalf("invalid nested command: %+v %v", nested, err)
	}
	help, err := parseArguments([]string{"--help"})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(help.Help, "native-host\n") {
		t.Fatal("internal entrypoints leaked into help")
	}
}
func TestIdentityMatchesJavaScript(t *testing.T) {
	for _, example := range contracts.Data.IPCCases {
		if result := daemonruntime.IPCIdentitySuffix(example.Paths); result != example.Suffix {
			t.Errorf("identity mismatch for %q: %s != %s", example.Paths, result, example.Suffix)
		}
	}
}
func TestCanonicalIdentityThroughSymlinks(t *testing.T) {
	root := t.TempDir()
	real := filepath.Join(root, "actual")
	if err := os.Mkdir(real, 0o700); err != nil {
		t.Fatal(err)
	}
	alias := filepath.Join(root, "alias")
	if err := os.Symlink(real, alias); err != nil {
		t.Skip(err)
	}
	one, err := daemonruntime.CanonicalPath(filepath.Join(real, "missing", "db"))
	if err != nil {
		t.Fatal(err)
	}
	two, err := daemonruntime.CanonicalPath(filepath.Join(alias, "missing", "db"))
	if err != nil || one != two {
		t.Fatalf("symlink identity mismatch: %s %s %v", one, two, err)
	}
}
func TestBundleConfiguration(t *testing.T) {
	resources := t.TempDir()
	t.Setenv("NEWSNEXT_CONFIG_DIR", filepath.Join(resources, "data"))
	if err := os.WriteFile(filepath.Join(resources, "build.json"), []byte(`{"framework":"mygo","production":true,"launcher":"../MacOS/NewsNext"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	args, err := parseArguments([]string{"status"})
	if err != nil {
		t.Fatal(err)
	}
	c, err := application(args, resources)
	if err != nil || !c.Production || !strings.HasPrefix(c.IPCName, "app.newsnext.daemon.") {
		t.Fatalf("wrong bundle identity: %+v %v", c, err)
	}
	args.Flags["production"] = false
	c, err = application(args, resources)
	if err != nil || c.Production || !strings.HasPrefix(c.IPCName, "app.newsnext.daemon.dev.") {
		t.Fatalf("wrong explicit identity: %+v %v", c, err)
	}
}
func TestBundledNativeDefaults(t *testing.T) {
	home := t.TempDir()
	if runtime.GOOS == "windows" {
		t.Setenv("USERPROFILE", home)
	} else {
		t.Setenv("HOME", home)
	}
	t.Setenv("NEWSNEXT_CONFIG_DIR", filepath.Join(home, "ignored-custom-root"))
	resources := t.TempDir()
	for _, production := range []bool{false, true} {
		data, _ := json.Marshal(buildManifest{Framework: "mygo", Production: production})
		if err := os.WriteFile(filepath.Join(resources, "build.json"), data, 0o600); err != nil {
			t.Fatal(err)
		}
		config, err := nativeApplication(resources)
		expected := filepath.Join(home, ".config", contracts.Identity(production).ConfigDirectory)
		if err != nil || config.Root != expected || config.Database != filepath.Join(expected, "data", "newsnext.history.db") || config.Production != production {
			t.Fatalf("native entry did not use its App identity: %+v %v", config, err)
		}
		args, err := parseArguments([]string{"install-native-host", "chrome", "--production=" + fmt.Sprint(production)})
		if err != nil {
			t.Fatal(err)
		}
		registration, err := application(args, resources)
		if err != nil || registration.Root != expected || registration.Endpoint != config.Endpoint {
			t.Fatalf("registration and native entry selected different connections: %+v %v", registration, err)
		}
	}
}

func TestNativeManifestIdentity(t *testing.T) {
	dev := nativeManifest("/host", false, false)
	prod := nativeManifest("/host", true, true)
	if dev["name"] != "app.newsnext.host.dev" || prod["name"] != "app.newsnext.host" {
		t.Fatal("native host identities drifted")
	}
	if !reflect.DeepEqual(dev["allowed_origins"], []string{"chrome-extension://fffbhllnihbpeaamlkppjajalnnaoloh/"}) {
		t.Fatal(dev)
	}
	if _, err := manifestPath("arc", false, "linux", "/user"); err == nil {
		t.Fatal("unsupported browser accepted")
	}
}

func TestNativeHostNeverLaunchesApp(t *testing.T) {
	for _, production := range []bool{false, true} {
		t.Run(fmt.Sprintf("production=%t", production), func(t *testing.T) {
			root := t.TempDir()
			endpoint := "/tmp/newsnext-native-" + ipc.NewID()
			if runtime.GOOS == "windows" {
				endpoint = `\\.\pipe\newsnext-native-` + ipc.NewID()
			}
			c := configuration{Root: root, Endpoint: endpoint, Resources: root, Logs: filepath.Join(root, "logs"), Production: production, Build: buildManifest{Framework: "mygo", Production: production, Launcher: "must-not-launch"}}
			var input, output bytes.Buffer
			if err := ipc.WriteFrame(&input, map[string]any{"type": "hello", "protocolVersion": contracts.Data.ProtocolVersion, "browser": map[string]any{"id": "offline", "browser": "Test", "extensionVersion": "1"}}, ipc.MaxFrame); err != nil {
				t.Fatal(err)
			}
			ctx, cancel := context.WithTimeout(context.Background(), 80*time.Millisecond)
			defer cancel()
			if _, err := run(ctx, arguments{Command: "native-host"}, c, &input, &output, io.Discard); err != nil {
				t.Fatal(err)
			}
			var messages []map[string]any
			for output.Len() > 0 {
				data, err := ipc.ReadFrame(&output, ipc.MaxFrame)
				if err != nil {
					t.Fatal(err)
				}
				var value map[string]any
				if err := json.Unmarshal(data, &value); err != nil {
					t.Fatal(err)
				}
				messages = append(messages, value)
			}
			if len(messages) != 1 || messages[0]["type"] != "error" || messages[0]["code"] != "TIMEOUT" {
				t.Fatalf("expected an authentication timeout: %+v", messages)
			}
			for _, name := range []string{"runtime", "logs"} {
				if _, err := os.Stat(filepath.Join(root, name)); !os.IsNotExist(err) {
					t.Fatalf("native host entered App startup and created %s: %v", name, err)
				}
			}
		})
	}
}

func TestUnavailableConnectionErrors(t *testing.T) {
	wrapped := &net.OpError{Op: "dial", Net: "unix", Err: &os.SyscallError{Syscall: "connect", Err: syscall.ENOENT}}
	if !ipc.Unavailable(wrapped) {
		t.Fatal("missing IPC endpoint must permit App startup")
	}
	for _, err := range []error{io.EOF, context.Canceled, context.DeadlineExceeded, errors.New("request failed")} {
		if ipc.Unavailable(err) {
			t.Fatalf("a request with an unknown outcome must not be retried: %v", err)
		}
	}
}
