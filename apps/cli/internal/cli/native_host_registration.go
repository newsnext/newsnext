package cli

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"time"

	"github.com/MoeForge/moego/json"
	"newsnext/cli/internal/contracts"
	"newsnext/cli/internal/ipc"
)

var browsers = []string{"chrome", "chromium", "edge", "firefox", "ego-lite", "dia", "arc", "quark"}
var macBrowsers = map[string]string{"chrome": "Google/Chrome", "chromium": "Chromium", "edge": "Microsoft Edge", "firefox": "Mozilla", "ego-lite": "Citro Labs/ego lite", "dia": "Dia/User Data", "arc": "Arc/User Data", "quark": "Quark"}
var linuxBrowsers = map[string]string{"chrome": ".config/google-chrome", "chromium": ".config/chromium", "edge": ".config/microsoft-edge", "firefox": ".mozilla"}
var registryBrowsers = map[string]string{"chrome": `Google\Chrome`, "chromium": "Chromium", "edge": `Microsoft\Edge`, "firefox": "Mozilla"}

type nativeHostManifest struct {
	Name       string   `json:"name"`
	Path       string   `json:"path"`
	Type       string   `json:"type"`
	Origins    []string `json:"allowed_origins"`
	Extensions []string `json:"allowed_extensions"`
}

func (m nativeHostManifest) authorized(browser string, production bool) bool {
	identity := contracts.Identity(production)
	allowed := m.Origins
	expected := "chrome-extension://" + identity.Extension.ID + "/"
	if browser == "firefox" {
		allowed = m.Extensions
		expected = identity.FirefoxExtensionID
	}
	for _, origin := range allowed {
		if origin == expected {
			return true
		}
	}
	return false
}

func registeredBrowsers(production bool, platform, home string) ([]string, error) {
	selected := []string{}
	for _, browser := range browsers {
		path, err := manifestPath(browser, production, platform, home)
		if err != nil {
			continue // This browser is not supported on the current platform.
		}
		data, err := os.ReadFile(path)
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return nil, err
		}
		var value nativeHostManifest
		// Missing executables are repairable. Unrecognized manifests stay intact.
		if json.Unmarshal(data, &value) == nil && value.Name == contracts.Identity(production).NativeHost && value.Type == "stdio" && value.authorized(browser, production) {
			selected = append(selected, browser)
		}
	}
	return selected, nil
}

func manifestPath(browser string, production bool, platform, home string) (string, error) {
	hostName := contracts.Identity(production).NativeHost
	switch platform {
	case "darwin":
		return filepath.Join(home, "Library/Application Support", macBrowsers[browser], "NativeMessagingHosts", hostName+".json"), nil
	case "linux":
		base := linuxBrowsers[browser]
		if base == "" {
			return "", fmt.Errorf("%s is unsupported on Linux", browser)
		}
		directory := "NativeMessagingHosts"
		if browser == "firefox" {
			directory = "native-messaging-hosts"
		}
		return filepath.Join(home, base, directory, hostName+".json"), nil
	case "windows":
		if registryBrowsers[browser] == "" {
			return "", fmt.Errorf("%s is unsupported on Windows", browser)
		}
		base := os.Getenv("LOCALAPPDATA")
		if base == "" {
			base = filepath.Join(home, "AppData/Local")
		}
		return filepath.Join(base, "NewsNext", "NativeMessagingHosts", browser, hostName+".json"), nil
	}
	return "", fmt.Errorf("Native Messaging is unsupported on %s", platform)
}
func nativeManifest(path string, firefox, production bool) map[string]any {
	identity := contracts.Identity(production)
	hostName := identity.NativeHost
	value := map[string]any{"name": hostName, "description": "NewsNext browser bridge", "path": path, "type": "stdio"}
	if firefox {
		value["allowed_extensions"] = []string{identity.FirefoxExtensionID}
	} else {
		value["allowed_origins"] = []string{"chrome-extension://" + identity.Extension.ID + "/"}
	}
	return value
}
func atomicFile(path string, data []byte, mode os.FileMode) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	file, err := os.CreateTemp(filepath.Dir(path), ".newsnext-*")
	if err != nil {
		return err
	}
	temporary := file.Name()
	defer os.Remove(temporary)
	if err = file.Chmod(mode); err == nil {
		_, err = file.Write(data)
	}
	closeErr := file.Close()
	if err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(temporary, path)
}

func installNative(c configuration, a arguments) (map[string]any, error) {
	name := contracts.Identity(c.Production).NativeHost
	selected := []string{}
	seen := map[string]bool{}
	for _, browser := range a.Positionals {
		if _, exists := macBrowsers[browser]; !exists {
			return nil, fmt.Errorf("Unknown browser: %s", browser)
		}
		if !seen[browser] {
			selected = append(selected, browser)
			seen[browser] = true
		}
	}
	family := a.Values["current-dir"]
	if len(selected) == 0 && family == "" && !a.Flags["registered"] {
		return nil, errors.New("Choose a browser or use --current-dir")
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return nil, err
	}
	if a.Flags["registered"] {
		selected, err = registeredBrowsers(c.Production, runtime.GOOS, home)
		if err != nil {
			return nil, err
		}
	}
	paths := []string{}
	if family != "" {
		cwd, err := os.Getwd()
		if err != nil {
			return nil, err
		}
		paths = append(paths, filepath.Join(cwd, name+".json"))
	} else {
		for _, browser := range selected {
			path, err := manifestPath(browser, c.Production, runtime.GOOS, home)
			if err != nil {
				return nil, err
			}
			paths = append(paths, path)
		}
	}
	// A source-checkout client discovers the matching running App without starting it.
	if c.Resources == "" {
		probe, cancel := context.WithTimeout(context.Background(), time.Second)
		data, err := ipc.Call(probe, c.Endpoint+".desktop", "status", map[string]any{})
		cancel()
		if err == nil {
			var desktop struct {
				Resources string `json:"resources"`
			}
			if json.Unmarshal(data, &desktop) == nil {
				c.Resources = desktop.Resources
			}
		}
	}
	manifest, err := bundle(c.Resources)
	if c.Resources == "" || err != nil || manifest.Production != c.Production {
		return nil, errors.New("Open the matching NewsNext App before registering its browser bridge")
	}
	launcher := filepath.Join(c.Resources, "bin", nativeHostExecutable())
	if info, err := os.Stat(launcher); err != nil || info.IsDir() || (runtime.GOOS != "windows" && info.Mode()&0o111 == 0) {
		return nil, errors.New("The App's Native Messaging executable is missing; rebuild the App")
	}
	for index, path := range paths {
		firefox := family == "firefox-based" || (family == "" && selected[index] == "firefox")
		data, err := json.MarshalIndent(nativeManifest(launcher, firefox, c.Production), "", "  ")
		if err != nil {
			return nil, err
		}
		if err := atomicFile(path, append(data, '\n'), 0o600); err != nil {
			return nil, err
		}
		if runtime.GOOS == "windows" && family == "" {
			command := exec.Command("reg.exe", "ADD", `HKCU\Software\`+registryBrowsers[selected[index]]+`\NativeMessagingHosts\`+name, "/ve", "/t", "REG_SZ", "/d", path, "/f")
			if output, err := command.CombinedOutput(); err != nil {
				return nil, fmt.Errorf("reg.exe: %s: %w", output, err)
			}
		}
	}
	return map[string]any{"launcher": launcher, "manifests": paths}, nil
}
func registration(browser string, production bool) (map[string]any, error) {
	name := contracts.Identity(production).NativeHost
	home, err := os.UserHomeDir()
	if err != nil {
		return nil, err
	}
	path, err := manifestPath(browser, production, runtime.GOOS, home)
	if err != nil {
		return nil, err
	}
	result := map[string]any{"browser": browser, "path": path, "present": false, "valid": false}
	data, err := os.ReadFile(path)
	if err != nil {
		result["present"] = !os.IsNotExist(err)
		result["error"] = err.Error()
		return result, nil
	}
	result["present"] = true
	var value nativeHostManifest
	if err := json.Unmarshal(data, &value); err != nil {
		result["error"] = err.Error()
		return result, nil
	}
	stat, err := os.Stat(value.Path)
	exists := err == nil && !stat.IsDir() && (runtime.GOOS == "windows" || stat.Mode()&0o111 != 0)
	authorized := value.authorized(browser, production)
	result["name"] = value.Name
	result["executable"] = value.Path
	result["executableExists"] = exists
	result["authorized"] = authorized
	result["valid"] = value.Name == name && value.Type == "stdio" && exists && authorized
	return result, nil
}
