package server

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
)

const maxReadItemBatch = 200

func validReadURL(value string) bool {
	u, err := url.Parse(value)
	return value != "" && len(value) <= 8192 && strings.TrimSpace(value) == value &&
		err == nil && u.Hostname() != "" && u.User == nil && (u.Scheme == "http" || u.Scheme == "https")
}

func (d *Database) readItemsPath() string {
	return strings.TrimSuffix(strings.TrimSuffix(d.path, filepath.Ext(d.path)), ".history") + ".read.db"
}

// Open lazily under readMu. Read state never enters Workspace, history or Feed reads.
func (d *Database) openReadItems(ctx context.Context) (*sql.DB, error) {
	if d.readItems != nil {
		return d.readItems, nil
	}
	path := d.readItemsPath()
	_, statErr := os.Stat(path)
	existing := statErr == nil
	if statErr != nil && !errors.Is(statErr, os.ErrNotExist) {
		return nil, statErr
	}
	if !existing && d.readonly {
		return nil, nil
	}
	if !existing {
		if err := initializeReadItems(ctx, path); err != nil {
			return nil, err
		}
	}
	db, err := sqliteOpen(path, true)
	if err != nil {
		return nil, err
	}
	var version int
	if err = db.QueryRowContext(ctx, "PRAGMA user_version").Scan(&version); err == nil && version != 1 {
		err = fmt.Errorf("Unsupported read state schema version %d; expected 1", version)
	}
	if err == nil {
		_, err = db.ExecContext(ctx, "SELECT url,read_at FROM read_items LIMIT 0")
	}
	if err != nil {
		db.Close()
		return nil, err
	}
	if !d.readonly {
		db.Close()
		db, err = sqliteOpen(path, false)
		if err != nil {
			return nil, err
		}
		_, err = db.ExecContext(ctx, "PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL")
		if err != nil {
			db.Close()
			return nil, err
		}
	}
	db.SetMaxOpenConns(1)
	d.readItems = db
	return db, nil
}

func initializeReadItems(ctx context.Context, path string) error {
	file, err := os.CreateTemp(filepath.Dir(path), ".newsnext-read-*.db")
	if err != nil {
		return err
	}
	temporary := file.Name()
	defer os.Remove(temporary)
	if err := file.Close(); err != nil {
		return err
	}
	db, err := sqliteOpen(temporary, false)
	if err != nil {
		return err
	}
	_, err = db.ExecContext(ctx, "BEGIN; CREATE TABLE read_items(url TEXT PRIMARY KEY NOT NULL,read_at INTEGER NOT NULL); PRAGMA user_version=1; COMMIT")
	closeErr := db.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(temporary, path)
}

func (d *Database) queryReadItems(ctx context.Context, urls []string) ([]string, error) {
	result := []string{}
	if len(urls) > maxReadItemBatch {
		return result, invalid("Read state queries accept at most 200 URLs")
	}
	for _, address := range urls {
		if !validReadURL(address) {
			return result, invalid("Invalid read item URL")
		}
	}
	if len(urls) == 0 {
		return result, nil
	}
	d.readMu.Lock()
	defer d.readMu.Unlock()
	db, err := d.openReadItems(ctx)
	if err != nil || db == nil {
		return result, err
	}
	args := make([]any, len(urls))
	for index, address := range urls {
		args[index] = address
	}
	rows, err := db.QueryContext(ctx, "SELECT url FROM read_items WHERE url IN ("+strings.TrimSuffix(strings.Repeat("?,", len(urls)), ",")+")", args...)
	if err != nil {
		return result, err
	}
	defer rows.Close()
	for rows.Next() {
		var address string
		if err := rows.Scan(&address); err != nil {
			return result, err
		}
		result = append(result, address)
	}
	return result, rows.Err()
}

func (d *Database) markItemRead(ctx context.Context, address string) error {
	if !validReadURL(address) {
		return invalid("Invalid read item URL")
	}
	if d.readonly {
		return fail("DATABASE_READ_ONLY", "Read state database is read-only")
	}
	d.readMu.Lock()
	defer d.readMu.Unlock()
	db, err := d.openReadItems(ctx)
	if err != nil {
		return err
	}
	_, err = db.ExecContext(ctx, "INSERT INTO read_items(url,read_at) VALUES(?,?) ON CONFLICT(url) DO NOTHING", address, now())
	return err
}
