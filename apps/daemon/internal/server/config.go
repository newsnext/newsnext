package server

import (
	"fmt"
	"os"
	"path/filepath"

	daemonruntime "newsnext/server/runtime"
)

type Options struct {
	Root, Database, Endpoint, Resources, WebDirectory, RuntimeDirectory string
	Production, Readonly, Create                                        bool
	OnStop                                                              func(bool)
}
type Config struct {
	Options
	Sources, Plugins, Widgets, Actions, Logs string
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
		options.Database = daemonruntime.DefaultDatabase(options.Root)
	}
	options.Database, err = daemonruntime.CanonicalPath(options.Database)
	if err != nil {
		return Config{}, err
	}
	if options.Endpoint == "" {
		options.Endpoint = os.Getenv("NEWSNEXT_DESKTOP_ENDPOINT")
	}
	if options.Endpoint == "" {
		name, err := daemonruntime.IPCName(text(environment["ipcPrefix"]), home, standard, options.Root, options.Database)
		if err != nil {
			return Config{}, err
		}
		options.Endpoint = daemonruntime.IPCEndpoint(name)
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
	return Config{Options: options, Sources: path("sources"), Plugins: path("plugins"), Widgets: path("widgets"), Actions: path("actions"), Logs: logs}, nil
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
