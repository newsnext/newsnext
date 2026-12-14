package cli

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/MoeForge/moego/json"
	"newsnext/cli/internal/contracts"
)

type configuration struct {
	Root, Database, Endpoint, IPCName, Sources, Widgets, Logs, Resources string
	Production                                                           bool
	Build                                                                buildManifest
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
		db = filepath.Join(c.Root, "data", "newsnext.history.db")
	}
	if c.Database, err = filepath.Abs(db); err != nil {
		return c, err
	}
	if a.Values["db"] != "" && !suppliedRoot {
		c.Root = filepath.Dir(c.Database)
	}
	path := func(name string) string {
		if value := os.Getenv("NEWSNEXT_" + strings.ToUpper(name) + "_PATH"); value != "" {
			absolute, _ := filepath.Abs(value)
			return absolute
		}
		return filepath.Join(c.Root, name)
	}
	c.Sources = path("sources")
	c.Widgets = path("widgets")
	c.Logs = os.Getenv("NEWSNEXT_LOG_DIR")
	if c.Logs == "" {
		c.Logs = filepath.Join(c.Root, "logs")
	}
	c.IPCName = a.Values["ipc-name"]
	if c.IPCName == "" {
		user := fmt.Sprint(os.Getuid())
		if runtime.GOOS == "windows" {
			hash := sha256.Sum256([]byte(home))
			user = hex.EncodeToString(hash[:])[:12]
		}
		c.IPCName = identity.IPCPrefix + "." + user
		dbIdentity, err := canonicalPath(c.Database)
		if err != nil {
			return c, err
		}
		rootIdentity, err := canonicalPath(c.Root)
		if err != nil {
			return c, err
		}
		defaultDB, err := canonicalPath(filepath.Join(standardRoot, "data", "newsnext.history.db"))
		if err != nil {
			return c, err
		}
		defaultRoot, err := canonicalPath(standardRoot)
		if err != nil {
			return c, err
		}
		if dbIdentity != defaultDB || rootIdentity != defaultRoot {
			c.IPCName += "." + identitySuffix([]string{dbIdentity, rootIdentity})
		}
	}
	if len(c.IPCName) < 1 || len(c.IPCName) > 80 || strings.ContainsAny(c.IPCName, "\\/\x00") {
		return c, errors.New("IPC name must be 1–80 characters without path separators")
	}
	c.Endpoint = "/tmp/" + c.IPCName
	if runtime.GOOS == "windows" {
		c.Endpoint = `\\.\pipe\` + c.IPCName
	}
	return c, nil
}

func canonicalPath(path string) (string, error) {
	path, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	resolved, err := filepath.EvalSymlinks(path)
	if err == nil {
		return resolved, nil
	}
	if !os.IsNotExist(err) || filepath.Dir(path) == path {
		return "", err
	}
	parent, err := canonicalPath(filepath.Dir(path))
	if err != nil {
		return "", err
	}
	return filepath.Join(parent, filepath.Base(path)), nil
}

// Match JSON.stringify exactly, including paths containing &, Unicode or U+2028.
func identitySuffix(paths []string) string {
	var b strings.Builder
	b.WriteByte('[')
	for i, path := range paths {
		if i > 0 {
			b.WriteByte(',')
		}
		b.WriteByte('"')
		for _, r := range path {
			switch r {
			case '"', '\\':
				b.WriteByte('\\')
				b.WriteRune(r)
			case '\b':
				b.WriteString(`\b`)
			case '\f':
				b.WriteString(`\f`)
			case '\n':
				b.WriteString(`\n`)
			case '\r':
				b.WriteString(`\r`)
			case '\t':
				b.WriteString(`\t`)
			default:
				if r < 32 {
					fmt.Fprintf(&b, `\u%04x`, r)
				} else {
					b.WriteRune(r)
				}
			}
		}
		b.WriteByte('"')
	}
	b.WriteByte(']')
	hash := sha256.Sum256([]byte(b.String()))
	return hex.EncodeToString(hash[:])[:12]
}
