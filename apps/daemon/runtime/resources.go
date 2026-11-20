package runtime

import (
	"errors"
	"os"
	"path/filepath"
	"strings"

	"github.com/MoeForge/moego/json"
)

// WebDirectory resolves the page shared by the desktop protocol and HTTP server.
// A development manifest points outside the resource trees watched by MyGo.
func WebDirectory(resources, external string) (string, error) {
	if external == "" {
		return filepath.Join(resources, "app", "daemon", "web"), nil
	}
	if !filepath.IsAbs(external) {
		return "", errors.New("external Web directory must be absolute")
	}
	return filepath.Clean(external), nil
}

// DaemonDirectory selects a completed development snapshot. Packaged builds run
// their bundled daemon. Running servers retain their snapshot until shutdown.
func DaemonDirectory(resources string) (string, error) {
	body, err := os.ReadFile(filepath.Join(resources, "build.json"))
	if err != nil {
		return "", err
	}
	var manifest struct {
		DaemonDirectory string `json:"daemonDirectory"`
	}
	if err := json.Unmarshal(body, &manifest); err != nil {
		return "", err
	}
	if manifest.DaemonDirectory == "" {
		return resources, nil
	}
	if !filepath.IsAbs(manifest.DaemonDirectory) {
		return "", errors.New("daemon directory must be absolute")
	}
	body, err = os.ReadFile(filepath.Join(manifest.DaemonDirectory, "current.json"))
	if err != nil {
		return "", err
	}
	var snapshot struct {
		Resources string `json:"resources"`
	}
	if err := json.Unmarshal(body, &snapshot); err != nil {
		return "", err
	}
	if !filepath.IsAbs(snapshot.Resources) || filepath.Dir(filepath.Clean(snapshot.Resources)) != filepath.Clean(manifest.DaemonDirectory) || !strings.HasPrefix(filepath.Base(snapshot.Resources), "snapshot-") {
		return "", errors.New("invalid daemon snapshot directory")
	}
	return filepath.Clean(snapshot.Resources), nil
}
