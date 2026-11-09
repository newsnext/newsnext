package server

import "path/filepath"

func PauseDesktop(root string) error {
	return writePrivateBytes(filepath.Join(root, "runtime/desktop/paused"), []byte("NewsNext was explicitly stopped. Open the desktop app to resume.\n"))
}
