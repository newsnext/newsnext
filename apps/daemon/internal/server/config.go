package server

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
)

type Options struct {
	Root, Database, Endpoint, Resources, WebDirectory, FrontendOrigin, DesktopToken string
	Production, Readonly, Create                                                    bool
	OnStop                                                                          func()
	OnOpenRadar                                                                     func(RadarConnection) error
}
type Config struct {
	Options
	Sources, Plugins, Insights, Actions, Logs string
}

func canonicalPath(path string) (string, error) {
	absolute, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	resolved, err := filepath.EvalSymlinks(absolute)
	if err == nil {
		return resolved, nil
	}
	if !os.IsNotExist(err) || filepath.Dir(absolute) == absolute {
		return "", err
	}
	parent, err := canonicalPath(filepath.Dir(absolute))
	return filepath.Join(parent, filepath.Base(absolute)), err
}
func ResolveConfig(options Options) (Config, error) {
	if err := initializeContracts(); err != nil {
		return Config{}, err
	}
	environment := contracts.Environments["development"]
	if options.Production {
		environment = contracts.Environments["production"]
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return Config{}, err
	}
	standard := filepath.Join(home, ".config", text(environment["configDirectory"]))
	if options.Root == "" {
		options.Root = os.Getenv("NEWSNEXT_CONFIG_DIR")
	}
	if options.Root == "" {
		options.Root = standard
	}
	options.Root, err = filepath.Abs(options.Root)
	if err != nil {
		return Config{}, err
	}
	if options.Database == "" {
		options.Database = os.Getenv("NEWSNEXT_DESKTOP_DATABASE")
	}
	if options.Database == "" {
		options.Database = filepath.Join(options.Root, "data", "newsnext.history.db")
	}
	options.Database, err = canonicalPath(options.Database)
	if err != nil {
		return Config{}, err
	}
	if options.Endpoint == "" {
		options.Endpoint = os.Getenv("NEWSNEXT_DESKTOP_ENDPOINT")
	}
	if options.Endpoint == "" {
		userID := strconv.Itoa(os.Getuid())
		if os.Getuid() < 0 {
			sum := sha256.Sum256([]byte(home))
			userID = hex.EncodeToString(sum[:])[:12]
		}
		name := text(environment["ipcPrefix"]) + "." + userID
		standardRoot, _ := canonicalPath(standard)
		standardDatabase, _ := canonicalPath(filepath.Join(standard, "data", "newsnext.history.db"))
		root, _ := canonicalPath(options.Root)
		if standardRoot != root || standardDatabase != options.Database {
			sum := sha256.Sum256([]byte(canonical([]string{options.Database, root})))
			name += "." + hex.EncodeToString(sum[:])[:12]
		}
		if runtime.GOOS == "windows" {
			options.Endpoint = `\\.\pipe\` + name
		} else {
			options.Endpoint = "/tmp/" + name
		}
	}
	if options.Resources == "" {
		executable, err := os.Executable()
		if err != nil {
			return Config{}, err
		}
		options.Resources = filepath.Dir(executable)
	}
	if options.WebDirectory == "" {
		options.WebDirectory = os.Getenv("NEWSNEXT_WEB_DIST")
	}
	if options.WebDirectory == "" {
		options.WebDirectory = filepath.Join(options.Resources, "web")
	}
	if options.Readonly && options.Create {
		return Config{}, fmt.Errorf("--readonly cannot be combined with --create")
	}
	path := func(name string) string {
		if override := os.Getenv("NEWSNEXT_" + upper(name) + "_PATH"); override != "" {
			return override
		}
		return filepath.Join(options.Root, name)
	}
	logs := os.Getenv("NEWSNEXT_LOG_DIR")
	if logs == "" {
		logs = filepath.Join(options.Root, "logs")
	}
	return Config{Options: options, Sources: path("sources"), Plugins: path("plugins"), Insights: path("insights"), Actions: path("actions"), Logs: logs}, nil
}
func upper(value string) string {
	b := []byte(value)
	for i, c := range b {
		if c >= 'a' && c <= 'z' {
			b[i] = c - 32
		}
	}
	return string(b)
}
