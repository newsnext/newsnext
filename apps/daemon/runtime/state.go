package runtime

import (
	"newsnext/server/protocol"
	"os"
	"path/filepath"

	"github.com/MoeForge/moego/json"
)

func InfoPath(root string) string  { return filepath.Join(root, "runtime", "server.json") }
func PausePath(root string) string { return filepath.Join(root, "runtime", "server", "paused") }

// Pause suppresses implicit background startup until an explicit Start/Restart.
func Pause(root string) error {
	path := PausePath(root)
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return err
	}
	return os.WriteFile(path, []byte("Server stopped. Start NewsNext explicitly to resume.\n"), 0600)
}
func ReadInfo(root string) (protocol.Info, error) {
	var info protocol.Info
	b, err := os.ReadFile(InfoPath(root))
	if err == nil {
		err = json.Unmarshal(b, &info)
	}
	return info, err
}
