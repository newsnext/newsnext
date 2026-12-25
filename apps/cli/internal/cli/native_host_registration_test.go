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
	catalog "newsnext/server/runtime/browser"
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
		var item catalog.Browser
		for _, b := range catalog.Presets(runtime.GOOS, home) {
			if b.ID == browser {
				item = b
			}
		}
		path, err := manifestPath(item, production)
		if err != nil {
			t.Fatal(err)
		}
		if err := catalog.WriteFile(path, data); err != nil {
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

func TestCustomBrowserRegistration(t *testing.T) {
	home, c := nativeRegistrationFixture(t)
	c.Root = filepath.Join(home, "dev")
	list := []catalog.Browser{
		{Name: "Test Chromium", App: filepath.Join(home, "first"), Family: catalog.Chromium, Location: filepath.Join(home, "test data")},
		{Name: "Test Firefox", App: filepath.Join(home, "second"), Family: catalog.Firefox, Location: filepath.Join(home, "firefox data")},
	}
	if err := catalog.Save(c.Root, list); err != nil {
		t.Fatal(err)
	}
	run := func(args ...string) []string {
		t.Helper()
		a, err := parseArguments(append([]string{"install-native-host"}, args...))
		if err != nil {
			t.Fatal(err)
		}
		result, err := installNative(c, a)
		if err != nil {
			t.Fatal(err)
		}
		return result["manifests"].([]string)
	}
	if got := run("--registered"); len(got) != 0 {
		t.Fatalf("save caused implicit registration: %v", got)
	}
	for i, b := range list {
		hosts := "NativeMessagingHosts"
		if i == 1 && runtime.GOOS == "linux" {
			hosts = "native-messaging-hosts"
		}
		path := filepath.Join(b.Location, hosts, "app.newsnext.host.dev.json")
		if got := run(b.Name); !reflect.DeepEqual(got, []string{path}) {
			t.Fatalf("%s: got %v", b.Name, got)
		}
		data, err := os.ReadFile(path)
		var manifest nativeHostManifest
		if err != nil || json.Unmarshal(data, &manifest) != nil || !manifest.authorized(b.Family, false) || manifest.authorized(b.Family, true) || (i == 1) != (len(manifest.Extensions) > 0) {
			t.Fatalf("incorrect family or runtime: %s %v", data, err)
		}
		if got := run("--registered"); len(got) != i+1 {
			t.Fatalf("refreshed wrong registrations %v", got)
		}
		report, err := registration(b, false)
		if err != nil || report["valid"] != true || report["browser"] != b.Name {
			t.Fatalf("diagnostics %v %v", report, err)
		}
	}
	if err := catalog.Save(c.Root, list[:1]); err != nil {
		t.Fatal(err)
	}
	if got := run("--registered"); len(got) != 1 {
		t.Fatalf("removed entry was refreshed %v", got)
	}
	if _, err := hostTargets(c, arguments{Positionals: []string{list[1].Name}}); err == nil {
		t.Fatal("removed entry still accepted")
	}
}

func TestSharedChromeHost(t *testing.T) {
	if runtime.GOOS != "darwin" && runtime.GOOS != "windows" {
		t.Skip("Linux browsers use their own directories")
	}
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("LOCALAPPDATA", home)
	browsers := []string{"brave", "opera", "chrome"}
	want := filepath.Join(home, "Library/Application Support/Google/Chrome/NativeMessagingHosts/app.newsnext.host.dev.json")
	if runtime.GOOS == "windows" {
		browsers = append(browsers, "vivaldi", "opera-gx")
		want = filepath.Join(home, "NewsNext", "NativeMessagingHosts", "chrome", "app.newsnext.host.dev.json")
	} else {
		browsers = append(browsers, "comet")
	}
	targets, err := hostTargets(configuration{}, arguments{Positionals: browsers})
	if err != nil || len(targets) != 1 || targets[0].path != want || targets[0].family != catalog.Chromium {
		t.Fatalf("expected one shared Chrome host at %s, got %v, %v", want, targets, err)
	}
	if runtime.GOOS == "windows" && targets[0].registry != `Google\Chrome` {
		t.Fatalf("wrong registry key %q", targets[0].registry)
	}
}

func TestFirefoxForkSharesMozillaHost(t *testing.T) {
	home, c := nativeRegistrationFixture(t)
	c.Root = filepath.Join(home, "dev")
	var firefox catalog.Browser
	for _, b := range catalog.Presets(runtime.GOOS, home) {
		if b.ID == catalog.Firefox {
			firefox = b
		}
	}
	fork := catalog.Browser{Name: "Fork", App: filepath.Join(home, "Fork.app"), Family: catalog.Firefox, Location: firefox.Location}
	if err := catalog.Save(c.Root, []catalog.Browser{fork}); err != nil {
		t.Fatal(err)
	}
	want, err := manifestPath(firefox, false)
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"zen", "Fork", "--registered"} {
		args, err := parseArguments([]string{"install-native-host", name})
		if err != nil {
			t.Fatal(err)
		}
		result, err := installNative(c, args)
		if err != nil || !reflect.DeepEqual(result["manifests"], []string{want}) {
			t.Fatalf("expected one shared Mozilla host for %s: %v, %v", name, result, err)
		}
	}
}
