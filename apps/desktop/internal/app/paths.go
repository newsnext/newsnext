package app

import (
	"errors"
	"os"
	"path/filepath"

	"github.com/MoeForge/moego/json"
	"github.com/egoist/mygo"
)

type desktopPaths struct {
	resources string
	root      string
	scheme    string
}

// Configure storage before App.Run initializes locale and window state.
// Locale generation never enters this path or writes user data.
func configurePaths() (desktopPaths, error) {
	resources, err := mygo.App.Path(mygo.PathResources)
	if err != nil {
		return desktopPaths{}, err
	}
	data, err := os.ReadFile(filepath.Join(resources, "build.json"))
	if err != nil {
		return desktopPaths{}, err
	}
	var manifest struct {
		ConfigDirectory string `json:"configDirectory"`
		DeepLinkScheme  string `json:"deepLinkScheme"`
	}
	if err := json.Unmarshal(data, &manifest); err != nil {
		return desktopPaths{}, err
	}
	directory := manifest.ConfigDirectory
	if directory == "" || filepath.Base(directory) != directory {
		return desktopPaths{}, errors.New("invalid desktop configuration directory")
	}
	if manifest.DeepLinkScheme == "" {
		return desktopPaths{}, errors.New("invalid desktop deep link scheme")
	}
	root := os.Getenv("NEWSNEXT_CONFIG_DIR")
	if root == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return desktopPaths{}, err
		}
		root = filepath.Join(home, ".config", directory)
	}
	root, err = filepath.Abs(root)
	if err != nil {
		return desktopPaths{}, err
	}
	mygo.App.SetPath(mygo.PathUserData, filepath.Join(root, "runtime", "desktop"))
	mygo.App.SetPath(mygo.PathCache, filepath.Join(root, "runtime", "desktop", "cache"))
	logs := os.Getenv("NEWSNEXT_LOG_DIR")
	if logs == "" {
		logs = filepath.Join(root, "logs")
	}
	mygo.App.SetPath(mygo.PathLogs, logs)
	return desktopPaths{resources: resources, root: root, scheme: manifest.DeepLinkScheme}, nil
}
