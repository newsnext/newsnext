package server

import (
	"context"
	"database/sql"
	_ "embed"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/MoeForge/moego/json"
	"github.com/liustack/sqlite"
)

//go:embed schema.sql
var historySchema string

const historyCacheConnections = 8
const sqliteBusyTimeout = 5000
const historySchemaVersion = 26

type Database struct {
	codec                 historyCodec
	history, cache, lease *sql.DB
	leaseConn             *sql.Conn
	writeMu               sync.Mutex
	readonly              bool
	path, cachePath       string
}

func sqliteOpen(path string, readonly bool, connections int) (*sql.DB, error) {
	return openSQLite(path, readonly, connections, sqliteBusyTimeout)
}

func openSQLite(path string, readonly bool, connections, busy int, options ...sqlite.Option) (*sql.DB, error) {
	u := &url.URL{Scheme: "file", Path: filepath.ToSlash(path)}
	q := url.Values{}
	q.Add("_pragma", fmt.Sprintf("busy_timeout(%d)", busy))
	q.Add("_pragma", "foreign_keys(1)")
	if readonly {
		q.Set("mode", "ro")
	} else {
		q.Set("mode", "rwc")
		q.Add("_pragma", "synchronous(FULL)")
	}
	u.RawQuery = q.Encode()
	connector, err := sqlite.NewConnector(u.String(), options...)
	if err != nil {
		return nil, err
	}
	db := sql.OpenDB(connector)
	db.SetMaxOpenConns(connections)
	// Retain each connection's page and prepared statement caches.
	db.SetMaxIdleConns(connections)
	if err := db.Ping(); err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}
func openDatabase(path string, readonly, create bool) (result *Database, err error) {
	_, statErr := os.Stat(path)
	existing := statErr == nil
	if statErr != nil && !errors.Is(statErr, os.ErrNotExist) {
		return nil, statErr
	}
	if !existing && (!create || readonly) {
		return nil, errors.New("Database does not exist; use --create to initialize a database")
	}
	d := &Database{readonly: readonly, path: path}
	defer func() {
		if err != nil {
			d.Close()
		}
	}()
	if !readonly {
		if err = os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			return nil, err
		}
		d.lease, err = openSQLite(path+".writer-lock", false, 1, 0)
		if err != nil {
			var locked interface{ Code() int }
			if errors.As(err, &locked) && (locked.Code() == 5 || locked.Code() == 6) {
				return nil, fail("ELOCKED", "Database is already open for writing in another process")
			}
			return nil, err
		}
		d.leaseConn, err = d.lease.Conn(context.Background())
		if err != nil {
			return nil, err
		}
		if _, err = d.leaseConn.ExecContext(context.Background(), "BEGIN EXCLUSIVE"); err != nil {
			return nil, fail("ELOCKED", "Database is already open for writing in another process")
		}
	}
	historyJSON := sqlite.WithFunction("history_json", 1, d.codec.decode, sqlite.DirectOnly)
	d.history, err = openSQLite(path, existing || readonly, historyCacheConnections, sqliteBusyTimeout, historyJSON)
	if err != nil {
		return nil, err
	}
	if !existing {
		var count int
		if err = d.history.QueryRow("SELECT count(*) FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").Scan(&count); err != nil {
			return nil, err
		}
		if count != 0 {
			return nil, errors.New("Refusing to initialize a nonempty unversioned database")
		}
		tx, txErr := d.history.Begin()
		if txErr != nil {
			return nil, txErr
		}
		if _, err = tx.Exec(historySchema); err == nil {
			err = createStorageTriggers(tx)
		}
		if err == nil {
			_, err = tx.Exec("INSERT INTO schema_metadata(id,version,created_at) VALUES(1,?,?)", historySchemaVersion, now())
		}
		if err != nil {
			tx.Rollback()
			return nil, err
		}
		if err = tx.Commit(); err != nil {
			return nil, err
		}
	}
	var version int
	if err = d.history.QueryRow("SELECT version FROM schema_metadata WHERE id=1").Scan(&version); err != nil {
		return nil, err
	}
	if version != historySchemaVersion {
		return nil, fmt.Errorf("Unsupported history schema version %d; expected %d", version, historySchemaVersion)
	}
	if existing && !readonly {
		d.history.Close()
		d.history, err = openSQLite(path, false, historyCacheConnections, sqliteBusyTimeout, historyJSON)
		if err != nil {
			return nil, err
		}
	}
	if !readonly {
		if _, err = d.history.Exec("PRAGMA journal_mode=WAL"); err != nil {
			return nil, err
		}
	}
	if err = d.codec.load(d.history); err != nil {
		return nil, err
	}
	cacheFile := strings.TrimSuffix(path, filepath.Ext(path)) + ".cache.db"
	if filepath.Base(path) == "newsnext.history.db" {
		cacheFile = strings.TrimSuffix(path, ".history.db") + ".cache.db"
	}
	d.cachePath = cacheFile
	if _, cacheErr := os.Stat(cacheFile); cacheErr == nil || !readonly {
		d.cache, err = sqliteOpen(cacheFile, readonly, historyCacheConnections)
		if err != nil {
			return nil, err
		}
		if !readonly {
			_, err = d.cache.Exec("PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS cache_entries(namespace TEXT NOT NULL,key TEXT NOT NULL,created_at INTEGER NOT NULL,expires_at INTEGER,value_json TEXT NOT NULL,PRIMARY KEY(namespace,key));CREATE INDEX IF NOT EXISTS cache_expiration ON cache_entries(expires_at); CREATE TABLE IF NOT EXISTS read_items(feed_id TEXT NOT NULL,item_id TEXT NOT NULL,read_at INTEGER NOT NULL,PRIMARY KEY(feed_id,item_id))")
			if err != nil {
				return nil, err
			}
		}
	}
	return d, nil
}
func (d *Database) Close() error {
	if d.history != nil {
		d.history.Close()
	}
	if d.cache != nil {
		d.cache.Close()
	}
	if d.leaseConn != nil {
		d.leaseConn.Close()
	}
	if d.lease != nil {
		return d.lease.Close()
	}
	return nil
}
func (d *Database) transaction(operation func(*sql.Tx) error) error {
	return d.transactionContext(context.Background(), operation)
}
func (d *Database) transactionContext(ctx context.Context, operation func(*sql.Tx) error) error {
	d.writeMu.Lock()
	defer d.writeMu.Unlock()
	return d.transactionLocked(ctx, operation, (*sql.Tx).Commit)
}

// Callers hold writeMu across any reads that determine what this writer should publish.
func (d *Database) transactionLocked(ctx context.Context, operation, commit func(*sql.Tx) error) error {
	if d.readonly {
		return fail("DATABASE_READ_ONLY", "Database is read-only")
	}
	tx, err := d.history.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := operation(tx); err != nil {
		return err
	}
	return commit(tx)
}

type CacheEntry struct {
	Value     json.RawMessage `json:"value"`
	CreatedAt int64           `json:"createdAt"`
	ExpiresAt *int64          `json:"expiresAt"`
}

func validateCache(namespace string, keys []string) error {
	if namespace == "" || len(namespace) > 128 || len(keys) > 100 {
		return invalid("Invalid cache namespace or key count")
	}
	for _, key := range keys {
		if key == "" || len(key) > 16384 {
			return invalid("Invalid cache key")
		}
	}
	return nil
}
func (d *Database) GetCache(ctx context.Context, namespace string, keys []string, expired bool) (map[string]CacheEntry, error) {
	result := map[string]CacheEntry{}
	if err := validateCache(namespace, keys); err != nil {
		return nil, err
	}
	if d.cache == nil || len(keys) == 0 {
		return result, nil
	}
	args := []any{namespace}
	for _, key := range keys {
		args = append(args, key)
	}
	rows, err := d.cache.QueryContext(ctx, "SELECT key,value_json,created_at,expires_at FROM cache_entries WHERE namespace=? AND key IN ("+strings.TrimSuffix(strings.Repeat("?,", len(keys)), ",")+")", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var key, value string
		var created int64
		var expires sql.NullInt64
		if err := rows.Scan(&key, &value, &created, &expires); err != nil {
			return nil, err
		}
		if expired || !expires.Valid || expires.Int64 > now() {
			entry := CacheEntry{Value: json.RawMessage(value), CreatedAt: created}
			if expires.Valid {
				entry.ExpiresAt = &expires.Int64
			}
			result[key] = entry
		}
	}
	return result, rows.Err()
}
func (d *Database) PutCache(ctx context.Context, namespace string, entries map[string]json.RawMessage, ttl int64, createdAt ...int64) error {
	keys := []string{}
	for key := range entries {
		keys = append(keys, key)
	}
	if err := validateCache(namespace, keys); err != nil {
		return err
	}
	if d.readonly || d.cache == nil {
		return fail("DATABASE_READ_ONLY", "Cache database is read-only")
	}
	if ttl < 0 || ttl > 315360000000 {
		return invalid("Invalid cache lifetime")
	}
	created := now()
	if len(createdAt) > 0 {
		created = createdAt[0]
	}
	var expiry any
	if ttl > 0 {
		expiry = created + ttl
	}
	for _, value := range entries {
		if len(value) > 16*1024*1024 || !json.Valid(value) {
			return invalid("Invalid cache value")
		}
	}
	const upsert = "INSERT INTO cache_entries VALUES(?,?,?,?,?) ON CONFLICT(namespace,key) DO UPDATE SET created_at=excluded.created_at,expires_at=excluded.expires_at,value_json=excluded.value_json"
	if len(entries) == 1 {
		// An autocommit write can share a commit with other queued writes.
		for key, value := range entries {
			_, err := d.cache.ExecContext(ctx, upsert, namespace, key, created, expiry, string(value))
			return err
		}
	}
	tx, err := d.cache.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for key, value := range entries {
		if _, err := tx.ExecContext(ctx, upsert, namespace, key, created, expiry, string(value)); err != nil {
			return err
		}
	}
	return tx.Commit()
}
