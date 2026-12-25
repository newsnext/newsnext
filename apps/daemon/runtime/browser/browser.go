// Package browser shares the local browser catalog between Settings and the
// bundled CLI. Entries describe applications, never individual extension IDs.
package browser

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/MoeForge/moego/json"
)

const (
	Chromium = "chromium"
	Firefox  = "firefox"
)

// Location is the browser's configuration directory, or its vendor key
// relative to HKCU\Software on Windows. Only custom entries have an App.
type Browser struct {
	ID       string `json:"-"`
	Name     string `json:"name"`
	App      string `json:"app"`
	Family   string `json:"family"`
	Location string `json:"location"`
}

func (b Browser) HostDirectory(platform string) string {
	sub := "NativeMessagingHosts"
	if platform == "linux" && b.Family == Firefox {
		sub = "native-messaging-hosts"
	}
	if filepath.Base(b.Location) == sub {
		return b.Location
	}
	return filepath.Join(b.Location, sub)
}

var (
	ErrDuplicate = errors.New("browser already listed")
	ErrInvalid   = errors.New("invalid browser configuration")
)

func validate(list []Browser) error {
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	seen := Presets(runtime.GOOS, home)
	for i, b := range list {
		preset := Identify(b.Name)
		if !filepath.IsLocal(b.Name) || b.Name == "." || strings.TrimSpace(b.Name) != b.Name || strings.HasPrefix(b.Name, "-") ||
			strings.ContainsAny(b.Name, "/\\\x00\r\n") || !filepath.IsAbs(b.App) || filepath.Clean(b.App) != b.App ||
			(b.Family != Firefox && b.Family != Chromium) || b.Location == "" {
			return ErrInvalid
		}
		if runtime.GOOS == "windows" {
			if !filepath.IsLocal(b.Location) || filepath.Clean(b.Location) != b.Location || b.Location == "." || strings.ContainsAny(b.Location, ":\"") {
				return ErrInvalid
			}
		} else if !filepath.IsAbs(b.Location) || filepath.Clean(b.Location) == "/" {
			return ErrInvalid
		}
		for _, other := range seen {
			if b.Family != other.Family && strings.EqualFold(b.HostDirectory(runtime.GOOS), other.HostDirectory(runtime.GOOS)) {
				return ErrInvalid
			}
			if other.ID == preset.ID || strings.EqualFold(b.Name, other.Name) || strings.EqualFold(b.App, other.App) {
				return ErrDuplicate
			}
		}
		list[i].ID = b.Name
		seen = append(seen, list[i])
	}
	return nil
}

func customPath(root string) string { return filepath.Join(root, "runtime", "browsers.json") }

func Load(root string) ([]Browser, error) {
	if root == "" {
		return nil, nil
	}
	data, err := os.ReadFile(customPath(root))
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var list []Browser
	if err := json.Unmarshal(data, &list); err != nil {
		return nil, err
	}
	if err := validate(list); err != nil {
		return nil, err
	}
	return list, nil
}

// Catalog lists the supported presets and validated custom browsers.
func Catalog(root string) ([]Browser, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil, err
	}
	custom, err := Load(root)
	return append(Presets(runtime.GOOS, home), custom...), err
}

func Save(root string, list []Browser) error {
	if root == "" {
		return ErrInvalid
	}
	if err := validate(list); err != nil {
		return err
	}
	data, err := json.MarshalIndent(list, "", "  ")
	if err != nil {
		return err
	}
	return WriteFile(customPath(root), append(data, '\n'))
}

// WriteFile atomically publishes a private catalog or host manifest.
func WriteFile(path string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	file, err := os.CreateTemp(filepath.Dir(path), ".newsnext-*")
	if err != nil {
		return err
	}
	temporary := file.Name()
	defer os.Remove(temporary)
	if err = file.Chmod(0o600); err == nil {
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
