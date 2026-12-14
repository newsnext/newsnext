package server

import (
	"context"
	"database/sql"
)

func (d *Database) Retain(scope string, load Load) (bool, error) {
	inserted, _, err := d.retainContext(context.Background(), scope, load, nil)
	return inserted, err
}

func (d *Database) retainContext(ctx context.Context, scope string, load Load, projection *cardProjection) (bool, bool, error) {
	d.writeMu.Lock()
	defer d.writeMu.Unlock()
	return d.retainLocked(ctx, scope, load, projection, (*sql.Tx).Commit)
}
