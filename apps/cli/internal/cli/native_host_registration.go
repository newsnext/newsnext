package cli

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"time"

	"github.com/MoeForge/moego/json"
	"newsnext/cli/internal/contracts"
	"newsnext/cli/internal/ipc"
	"newsnext/server/runtime/browser"
)

func presetBrowserIDs() []string {
	var ids []string
	for _, item := range browser.Presets(runtime.GOOS, "") {
		ids = append(ids, item.ID)
	}
	return ids
}

type nativeHostManifest struct {
	Name       string   `json:"name"`
	Path       string   `json:"path"`
	Type       string   `json:"type"`
	Origins    []string `json:"allowed_origins"`
	Extensions []string `json:"allowed_extensions"`
}

func (m nativeHostManifest) authorized(family string, production bool) bool {
	identity := contracts.Identity(production)
	allowed := m.Origins
	expected := "chrome-extension://" + identity.Extension.ID + "/"
	if family == browser.Firefox {
		allowed = m.Extensions
		expected = identity.FirefoxExtensionID
	}
	return slices.Contains(allowed, expected)
}

func manifestPath(b browser.Browser, production bool) (string, error) {
	if b.Location == "" {
		return "", fmt.Errorf("%s is unsupported on %s", b.ID, runtime.GOOS)
	}
	file := contracts.Identity(production).NativeHost + ".json"
	if runtime.GOOS == "windows" {
		base := os.Getenv("LOCALAPPDATA")
		if base == "" {
			home, err := os.UserHomeDir()
			if err != nil {
				return "", err
			}
			base = filepath.Join(home, "AppData/Local")
		}
		// Browsers that read the same registry value must point to one
		// manifest, including when refreshing an existing registration.
		id := b.ID
		switch strings.ToLower(b.Location) {
		case `google\chrome`:
			id = "chrome"
		case "mozilla":
			id = "firefox"
		}
		return filepath.Join(base, "NewsNext", "NativeMessagingHosts", id, file), nil
	}
	return filepath.Join(b.HostDirectory(runtime.GOOS), file), nil
}

type hostTarget struct {
	path, family, registry string
}

func hostTargets(c configuration, a arguments) ([]hostTarget, error) {
	if family := a.Values["current-dir"]; family != "" {
		cwd, err := os.Getwd()
		if err != nil {
			return nil, err
		}
		return []hostTarget{{path: filepath.Join(cwd, contracts.Identity(c.Production).NativeHost+".json"), family: strings.TrimSuffix(family, "-based")}}, nil
	}
	refresh := a.Flags["registered"]
	if !refresh && len(a.Positionals) == 0 {
		return nil, errors.New("Choose a browser or use --current-dir")
	}
	catalog, err := browser.Catalog(c.Root)
	if err != nil {
		return nil, err
	}
	if !refresh {
		var selected []browser.Browser
		for _, id := range a.Positionals {
			i := slices.IndexFunc(catalog, func(b browser.Browser) bool { return b.ID == id })
			if i < 0 {
				return nil, fmt.Errorf("Unknown browser: %s", id)
			}
			selected = append(selected, catalog[i])
		}
		catalog = selected
	}
	var targets []hostTarget
	seen := map[string]bool{}
	for _, b := range catalog {
		path, err := manifestPath(b, c.Production)
		if err != nil {
			return nil, err
		}
		// Related browsers can use the same Native Messaging directory.
		if seen[path] {
			continue
		}
		seen[path] = true
		if refresh {
			data, err := os.ReadFile(path)
			if os.IsNotExist(err) {
				continue
			}
			if err != nil {
				return nil, err
			}
			var value nativeHostManifest
			// A moved launcher is repairable. Leave unrelated manifests alone.
			if json.Unmarshal(data, &value) != nil || value.Name != contracts.Identity(c.Production).NativeHost || value.Type != "stdio" || !value.authorized(b.Family, c.Production) {
				continue
			}
		}
		targets = append(targets, hostTarget{path, b.Family, b.Location})
	}
	return targets, nil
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

func installNative(c configuration, a arguments) (map[string]any, error) {
	targets, err := hostTargets(c, a)
	if err != nil {
		return nil, err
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
	paths := make([]string, 0, len(targets))
	for _, target := range targets {
		data, err := json.MarshalIndent(nativeManifest(launcher, target.family == browser.Firefox, c.Production), "", "  ")
		if err != nil {
			return nil, err
		}
		if err := browser.WriteFile(target.path, append(data, '\n')); err != nil {
			return nil, err
		}
		if runtime.GOOS == "windows" && target.registry != "" {
			name := contracts.Identity(c.Production).NativeHost
			command := exec.Command("reg.exe", "ADD", `HKCU\Software\`+target.registry+`\NativeMessagingHosts\`+name, "/ve", "/t", "REG_SZ", "/d", target.path, "/f")
			if output, err := command.CombinedOutput(); err != nil {
				return nil, fmt.Errorf("reg.exe: %s: %w", output, err)
			}
		}
		paths = append(paths, target.path)
	}
	return map[string]any{"launcher": launcher, "manifests": paths}, nil
}

func registration(b browser.Browser, production bool) (map[string]any, error) {
	name := contracts.Identity(production).NativeHost
	path, err := manifestPath(b, production)
	if err != nil {
		return nil, err
	}
	result := map[string]any{"browser": b.ID, "path": path, "present": false, "valid": false}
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
	authorized := value.authorized(b.Family, production)
	result["name"] = value.Name
	result["executable"] = value.Path
	result["executableExists"] = exists
	result["authorized"] = authorized
	result["valid"] = value.Name == name && value.Type == "stdio" && exists && authorized
	return result, nil
}
