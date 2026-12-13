package server

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
)

// Derived data only. Group by stream and hour so the settings window never
// has to read individual item bodies. The same weights are used for backfill,
// incremental updates and subtracting observations protected by offline cards.
const storageHour = 3600000
const observationWeight = "64+octet_length(@.dataset_id)+ifnull(octet_length(@.metadata_json),0)"
const searchWeight = "32+octet_length(@.item_key)+octet_length(@.url)+octet_length(@.value_json)+octet_length(@.title_folded)+octet_length(@.text_folded)"
const addStorage = `INSERT INTO storage_hours_v1(kind,owner,hour,weight) VALUES(?,?,?,?)
 ON CONFLICT(kind,owner,hour) DO UPDATE SET weight=weight+excluded.weight`

type storageTable struct{ table, owner, weight string }

var storageTables = []storageTable{
	{"history_observations", "dataset_id", observationWeight},
	{"history_search_items", "logical_stream_key", searchWeight},
}

func (t storageTable) delta(row, sign string) string {
	return fmt.Sprintf(`INSERT INTO storage_hours_v1 VALUES('%s',%s.%s,%s.observed_at/%d,%s(%s))
 ON CONFLICT(kind,owner,hour) DO UPDATE SET weight=weight+excluded.weight;`,
		t.table, row, t.owner, row, storageHour, sign, strings.ReplaceAll(t.weight, "@", row))
}

func installStorageIndex(ctx context.Context, tx *sql.Tx) error {
	if _, err := tx.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS storage_hours_v1(
 kind TEXT NOT NULL,owner TEXT NOT NULL,hour INTEGER NOT NULL,weight INTEGER NOT NULL,
 PRIMARY KEY(kind,owner,hour)) WITHOUT ROWID;
 DELETE FROM storage_hours_v1;`); err != nil {
		return err
	}
	for _, t := range storageTables {
		plus, minus := t.delta("new", "+"), t.delta("old", "-")
		minus += fmt.Sprintf("DELETE FROM storage_hours_v1 WHERE kind='%s' AND owner=old.%s AND hour=old.observed_at/%d AND weight=0;", t.table, t.owner, storageHour)
		for op, body := range map[string]string{"insert": plus, "delete": minus, "update": minus + plus} {
			statement := fmt.Sprintf("CREATE TRIGGER IF NOT EXISTS storage_v1_%s_%s AFTER %s ON %s BEGIN %s END", t.table, op, op, t.table, body)
			if _, err := tx.ExecContext(ctx, statement); err != nil {
				return err
			}
		}
	}
	return nil
}

// Install change tracking and pin a WAL snapshot under the same writer lock.
// During the long read, new writes accumulate signed deltas. A cancelled build
// has no completion marker and starts fresh on the next launch.
func (d *Database) storageSnapshot(ctx context.Context) (*sql.Tx, error) {
	d.writeMu.Lock()
	defer d.writeMu.Unlock()
	var ready int
	err := d.history.QueryRowContext(ctx, "SELECT count(*) FROM sqlite_schema WHERE name='storage_hours_v1' AND type='table'").Scan(&ready)
	if err != nil {
		return nil, err
	}
	if ready != 0 {
		err = d.history.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM storage_hours_v1 WHERE kind='ready')").Scan(&ready)
		if err != nil || ready != 0 {
			return nil, err
		}
	}
	if err = d.transactionLocked(ctx, func(tx *sql.Tx) error { return installStorageIndex(ctx, tx) }, (*sql.Tx).Commit); err != nil {
		return nil, err
	}
	tx, err := d.history.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, err
	}
	if err = tx.QueryRowContext(ctx, "SELECT count(*) FROM storage_hours_v1").Scan(&ready); err != nil {
		tx.Rollback()
		return nil, err
	}
	return tx, nil
}

func (d *Database) prepareStorageIndex(ctx context.Context) error {
	tx, err := d.storageSnapshot(ctx)
	if err != nil || tx == nil {
		return err
	}
	defer tx.Rollback()
	type bucket struct {
		kind, owner  string
		hour, weight int64
	}
	var buckets []bucket
	for _, t := range storageTables {
		query := fmt.Sprintf("SELECT %s,observed_at/%d,sum(%s) FROM %s AS v NOT INDEXED GROUP BY 1,2", t.owner, storageHour, strings.ReplaceAll(t.weight, "@", "v"), t.table)
		rows, err := tx.QueryContext(ctx, query)
		if err != nil {
			return err
		}
		for rows.Next() {
			b := bucket{kind: t.table}
			if err = rows.Scan(&b.owner, &b.hour, &b.weight); err != nil {
				rows.Close()
				return err
			}
			buckets = append(buckets, b)
		}
		if err = rows.Err(); err != nil {
			return err
		}
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	return d.transactionContext(ctx, func(write *sql.Tx) error {
		insert, err := write.PrepareContext(ctx, addStorage)
		if err != nil {
			return err
		}
		defer insert.Close()
		for _, b := range buckets {
			if _, err = insert.ExecContext(ctx, b.kind, b.owner, b.hour, b.weight); err != nil {
				return err
			}
		}
		_, err = write.ExecContext(ctx, "DELETE FROM storage_hours_v1 WHERE weight=0; INSERT INTO storage_hours_v1 VALUES('ready','',0,0)")
		return err
	})
}
