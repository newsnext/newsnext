package cli

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"

	"github.com/MoeForge/moego/json"
)

func nativeRegistrationFixture(t *testing.T) (string, configuration) {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("native registration writes the Windows user registry")
	}
	home, resources := t.TempDir(), t.TempDir()
	t.Setenv("HOME", home)
	if err := os.WriteFile(filepath.Join(resources, "build.json"), []byte(`{"framework":"mygo","production":false}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(resources, "bin"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(resources, "bin", nativeHostExecutable()), []byte("installed host"), 0o755); err != nil {
		t.Fatal(err)
	}
	return home, configuration{Resources: resources}
}

func TestRefreshRegisteredNativeHosts(t *testing.T) {
	home, config := nativeRegistrationFixture(t)
	old := filepath.Join(home, "removed-build", nativeHostExecutable())
	registered := map[string]string{}
	write := func(browser string, production bool, data []byte) string {
		t.Helper()
		path, err := manifestPath(browser, production, runtime.GOOS, home)
		if err != nil {
			t.Fatal(err)
		}
		if err := atomicFile(path, data, 0o600); err != nil {
			t.Fatal(err)
		}
		return path
	}
	for _, browser := range []string{"chrome", "firefox"} {
		data, _ := json.Marshal(nativeManifest(old, browser == "firefox", false))
		registered[browser] = write(browser, false, data)
	}
	foreign := nativeManifest(old, false, false)
	foreign["allowed_origins"] = []string{"chrome-extension://different-extension/"}
	data, _ := json.Marshal(foreign)
	preserved := map[string][]byte{write("edge", false, data): data}
	preserved[write("chromium", false, []byte("{broken"))] = []byte("{broken")
	data, _ = json.Marshal(nativeManifest(old, false, true))
	preserved[write("chrome", true, data)] = data
	args, err := parseArguments([]string{"install-native-host", "--registered"})
	if err != nil {
		t.Fatal(err)
	}
	result, err := installNative(config, args)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(result["manifests"], []string{registered["chrome"], registered["firefox"]}) {
		t.Fatalf("refreshed unexpected browsers: %v", result)
	}
	for browser, path := range registered {
		data, err := os.ReadFile(path)
		var manifest nativeHostManifest
		if err != nil || json.Unmarshal(data, &manifest) != nil || manifest.Path != filepath.Join(config.Resources, "bin", nativeHostExecutable()) || !manifest.authorized(browser, false) {
			t.Fatalf("did not repair the missing host for %s: %s %v", browser, data, err)
		}
	}
	for path, before := range preserved {
		if after, err := os.ReadFile(path); err != nil || !bytes.Equal(before, after) {
			t.Fatalf("changed an unrelated registration: %s %v", path, err)
		}
	}
}

func TestRefreshNativeHostsWithoutRegistrations(t *testing.T) {
	home, config := nativeRegistrationFixture(t)
	args, err := parseArguments([]string{"install-native-host", "--registered"})
	if err != nil {
		t.Fatal(err)
	}
	var output, diagnostics bytes.Buffer
	code, err := run(context.Background(), args, config, strings.NewReader(""), &output, &diagnostics)
	if err != nil || code != 0 || diagnostics.Len() != 0 || !strings.Contains(output.String(), "No registered browser bridges") {
		t.Fatalf("invalid empty refresh: %d %s %s %v", code, &output, &diagnostics, err)
	}
	if files, err := os.ReadDir(home); err != nil || len(files) != 0 {
		t.Fatalf("created registrations without an existing browser: %v %v", files, err)
	}
}

func TestRegisteredBrowserSelectionArguments(t *testing.T) {
	for _, argv := range [][]string{{"install-native-host", "--registered", "chrome"}, {"install-native-host", "--registered", "--current-dir", "chromium-based"}} {
		if _, err := parseArguments(argv); err == nil {
			t.Fatalf("accepted conflicting registration selection: %v", argv)
		}
	}
}
