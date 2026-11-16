package lifecycle

import (
	"errors"
	"path/filepath"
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
