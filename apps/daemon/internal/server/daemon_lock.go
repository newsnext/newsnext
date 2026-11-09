package server

import (
	"context"
	"os"
	"path/filepath"
	"time"

	"github.com/gofrs/flock"
)

// The root lock covers Workspace and configuration as well as SQLite. It stays
// held until every request and database has drained, independently of the shell.
func acquireDaemonLock(ctx context.Context, root string) (func(), error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	directory := filepath.Join(root, "runtime")
	if err := os.MkdirAll(directory, 0700); err != nil {
		return nil, err
	}
	lock := flock.New(filepath.Join(directory, "daemon.lock"))
	deadline, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	locked, err := lock.TryLockContext(deadline, 50*time.Millisecond)
	if err == nil {
		err = deadline.Err()
	}
	if err == nil && !locked {
		err = fail("ELOCKED", "Configuration directory is already owned by another daemon")
	}
	if err != nil {
		lock.Close()
		return nil, err
	}
	return func() { _ = lock.Close() }, nil
}
