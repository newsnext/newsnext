package cli

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/MoeForge/moego/json"
	"newsnext/cli/internal/contracts"
	daemonruntime "newsnext/server/runtime"
)

type configuration struct {
	Root, Database, Endpoint, IPCName, Logs, Resources string
	Production                                         bool
	Build                                              buildManifest
}
type buildManifest struct {
	Framework  string `json:"framework"`
	Production bool   `json:"production"`
	Launcher   string `json:"launcher"`
}

func nativeHostExecutable() string {
	if runtime.GOOS == "windows" {
		return "newsnext-native-host.exe"
	}
	return "newsnext-native-host"
}

// The bundled browser entry always uses its App's standard runtime identity.
func nativeApplication(resources string) (configuration, error) {
	if resources == "" {
		executable, err := executablePath()
		if err != nil {
			return configuration{}, err
		}
		resources = filepath.Dir(filepath.Dir(executable))
	}
	manifest, err := bundle(resources)
	if err != nil {
		return configuration{}, err
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return configuration{}, err
	}
	a := arguments{Command: "native-host", Values: map[string]string{"config-dir": filepath.Join(home, ".config", contracts.Identity(manifest.Production).ConfigDirectory)}, Flags: map[string]bool{}}
	return application(a, resources)
}

func executablePath() (string, error) {
	executable, err := os.Executable()
	if err != nil {
		return "", err
	}
	return filepath.EvalSymlinks(executable)
}
func bundle(resources string) (buildManifest, error) {
	var value buildManifest
	data, err := os.ReadFile(filepath.Join(resources, "build.json"))
	if err != nil {
		return value, err
	}
	if err = json.Unmarshal(data, &value); err != nil {
		return value, err
	}
	if value.Framework != "mygo" {
		return value, errors.New("not a NewsNext App bundle")
	}
	return value, nil
}

func executableBundle() (string, buildManifest) {
	if executable, err := executablePath(); err == nil {
		resources := filepath.Dir(filepath.Dir(executable))
		if manifest, err := bundle(resources); err == nil {
			return resources, manifest
		}
	}
	return "", buildManifest{}
}

func application(a arguments, resources string) (configuration, error) {
	var c configuration
	if resources == "" {
		c.Resources, c.Build = executableBundle()
	} else {
		manifest, err := bundle(resources)
		if err != nil {
			return c, err
		}
		c.Resources = resources
		c.Build = manifest
	}
	c.Production = c.Build.Production
	if value, ok := a.Flags["production"]; ok {
		c.Production = value
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return c, err
	}
	identity := contracts.Identity(c.Production)
	standardRoot := filepath.Join(home, ".config", identity.ConfigDirectory)
	root := a.Values["config-dir"]
	if root == "" && a.Command != "install-native-host" {
		root = os.Getenv("NEWSNEXT_CONFIG_DIR")
	}
	suppliedRoot := root != ""
	if root == "" {
		root = standardRoot
	}
	if c.Root, err = filepath.Abs(root); err != nil {
		return c, err
	}
	db := a.Values["db"]
	if db == "" {
		db = daemonruntime.DefaultDatabase(c.Root)
	}
	if c.Database, err = filepath.Abs(db); err != nil {
		return c, err
	}
	if a.Values["db"] != "" && !suppliedRoot {
		c.Root = filepath.Dir(c.Database)
	}
	c.Logs = os.Getenv("NEWSNEXT_LOG_DIR")
	if c.Logs == "" {
		c.Logs = filepath.Join(c.Root, "logs")
	}
	c.IPCName = a.Values["ipc-name"]
	if c.IPCName == "" {
		c.IPCName, err = daemonruntime.IPCName(identity.IPCPrefix, home, standardRoot, c.Root, c.Database)
		if err != nil {
			return c, err
		}
	}
	if len(c.IPCName) < 1 || len(c.IPCName) > 80 || strings.ContainsAny(c.IPCName, "\\/\x00") {
		return c, errors.New("IPC name must be 1–80 characters without path separators")
	}
	c.Endpoint = daemonruntime.IPCEndpoint(c.IPCName)
	return c, nil
}
