package server

import (
	"context"
	"database/sql"
	"net/url"
	"os"
	"path/filepath"
	"time"
)

func AcquireDesktopLease(ctx context.Context, root string) (func(), error) {
	directory := filepath.Join(root, "runtime/desktop")
	if err := os.MkdirAll(directory, 0700); err != nil {
		return nil, err
	}
	path := filepath.Join(directory, "instance.sqlite")
	u := &url.URL{Scheme: "file", Path: filepath.ToSlash(path)}
	q := url.Values{}
	q.Add("_pragma", "busy_timeout(0)")
	u.RawQuery = q.Encode()
	db, err := sql.Open("sqlite", u.String())
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	conn, err := db.Conn(ctx)
	if err != nil {
		db.Close()
		return nil, err
	}
	release := func() { conn.Close(); db.Close() }
	deadline, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	for {
		if _, err := conn.ExecContext(deadline, "BEGIN EXCLUSIVE"); err == nil {
			return release, nil
		}
		select {
		case <-deadline.Done():
			release()
			return nil, deadline.Err()
		case <-time.After(50 * time.Millisecond):
		}
	}
}
func PauseDesktop(root string) error {
	return writePrivateBytes(filepath.Join(root, "runtime/desktop/paused"), []byte("NewsNext was explicitly stopped. Open the desktop app to resume.\n"))
}
