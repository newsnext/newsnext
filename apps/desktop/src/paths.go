package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"

	"github.com/egoist/mygo"
)

// Configure storage before App.Run initializes locale, window state or WebView data.
// Binding generation never enters this path or writes user data.
func configurePaths() (string, string, string, error) {
	resources, err := mygo.App.Path(mygo.PathResources)
	if err != nil {
		return "", "", "", err
	}
	data, err := os.ReadFile(filepath.Join(resources, "build.json"))
	if err != nil {
		return "", "", "", err
	}
	var manifest struct {
		ConfigDirectory string `json:"configDirectory"`
		DeepLinkScheme  string `json:"deepLinkScheme"`
	}
	if err := json.Unmarshal(data, &manifest); err != nil {
		return "", "", "", err
	}
	directory := manifest.ConfigDirectory
	if directory == "" || filepath.Base(directory) != directory {
		return "", "", "", errors.New("invalid desktop configuration directory")
	}
	if manifest.DeepLinkScheme == "" {
		return "", "", "", errors.New("invalid desktop deep link scheme")
	}
	root := os.Getenv("NEWSNEXT_CONFIG_DIR")
	if root == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", "", "", err
		}
		root = filepath.Join(home, ".config", directory)
	}
	root, err = filepath.Abs(root)
	if err != nil {
		return "", "", "", err
	}
	mygo.App.SetPath(mygo.PathUserData, filepath.Join(root, "runtime", "desktop", "webview"))
	mygo.App.SetPath(mygo.PathCache, filepath.Join(root, "runtime", "desktop", "cache"))
	logs := os.Getenv("NEWSNEXT_LOG_DIR")
	if logs == "" {
		logs = filepath.Join(root, "logs")
	}
	mygo.App.SetPath(mygo.PathLogs, logs)
	return resources, root, manifest.DeepLinkScheme, nil
}

func pauseDesktop(root string) error {
	path := desktopPausePath(root)
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	return os.WriteFile(path, []byte("NewsNext was explicitly stopped. Open the desktop app to resume.\n"), 0o600)
}

func desktopPausePath(root string) string { return filepath.Join(root, "runtime", "desktop", "paused") }
