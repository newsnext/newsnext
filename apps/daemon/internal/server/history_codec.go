package server

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"sync/atomic"

	"github.com/klauspost/compress/dict"
	"github.com/klauspost/compress/zstd"
)

// TEXT is uncompressed. BLOBs are complete Zstd frames with an embedded
// dictionary ID (zero for ordinary compression). Never chain content versions.
const maxHistoryFrame = 16 << 20

type historyCodec struct {
	decoder atomic.Pointer[zstd.Decoder]
	// The writer is serialized by Database.writeMu. Keep only one encoder.
	dictionaries map[int64][]byte
	encoder      *zstd.Encoder
	encoderID    int64
}

func (c *historyCodec) load(db *sql.DB) error {
	rows, err := db.Query("SELECT id,dictionary FROM history_dictionaries")
	if err != nil {
		return err
	}
	defer rows.Close()
	// Readers may still hold a pinned WAL snapshot from before cleanup.
	// Retired IDs stay decodable for the lifetime of this database handle.
	next := c.dictionaries
	if next == nil {
		next = map[int64][]byte{}
	}
	for rows.Next() {
		var id uint32
		var data []byte
		if err := rows.Scan(&id, &data); err != nil {
			return err
		}
		info, err := zstd.InspectDictionary(data)
		if err != nil || info.ID() != id {
			return fmt.Errorf("invalid history dictionary %d", id)
		}
		next[int64(id)] = data
	}
	if err := rows.Err(); err != nil {
		return err
	}

	opts := []zstd.DOption{zstd.WithDecoderConcurrency(1), zstd.WithDecoderMaxMemory(maxHistoryFrame)}
	for _, data := range next {
		opts = append(opts, zstd.WithDecoderDicts(data))
	}
	decoder, err := zstd.NewReader(nil, opts...)
	if err != nil {
		return err
	}
	c.decoder.Store(decoder)
	c.dictionaries = next
	c.encoder = nil
	return nil
}

func (c *historyCodec) decode(args []driver.Value) (driver.Value, error) {
	switch v := args[0].(type) {
	case string:
		return v, nil
	case []byte:
		if len(v) == 0 {
			return nil, errors.New("empty compressed history content")
		}
		data, err := c.decoder.Load().DecodeAll(v, nil)
		if err != nil {
			return nil, fmt.Errorf("decode history content: %w", err)
		}
		return string(data), nil
	default:
		return nil, errors.New("invalid history payload")
	}
}

func (c *historyCodec) encode(id int64, raw []byte) (driver.Value, error) {
	if len(raw) < 64 || len(raw) > maxHistoryFrame {
		return string(raw), nil
	}
	dictionary := c.dictionaries[id]
	if id != 0 && dictionary == nil {
		return nil, fmt.Errorf("unknown history dictionary %d", id)
	}
	if c.encoder == nil || c.encoderID != id {
		opts := []zstd.EOption{zstd.WithEncoderConcurrency(1), zstd.WithLowerEncoderMem(true), zstd.WithWindowSize(128 << 10), zstd.WithEncoderLevel(zstd.SpeedDefault)}
		if dictionary != nil {
			opts = append(opts, zstd.WithEncoderDict(dictionary))
		}
		encoder, err := zstd.NewWriter(nil, opts...)
		if err != nil {
			return nil, err
		}
		c.encoder = encoder
		c.encoderID = id
	}
	frame := c.encoder.EncodeAll(raw, nil)
	if len(frame) >= len(raw) {
		return string(raw), nil
	}
	return frame, nil
}

// Train on bounded samples outside the write transaction. Existing frames
// keep their original codec. Dictionary IDs are never reassigned.
func (d *Database) trainHistoryDictionaries(ctx context.Context) error {
	rows, err := d.history.QueryContext(ctx, `SELECT i.source_id FROM history_items i
 WHERE NOT EXISTS (SELECT 1 FROM history_dictionaries h WHERE h.source_id=i.source_id)
 GROUP BY i.source_id HAVING count(*)>=500`)
	if err != nil {
		return err
	}
	defer rows.Close()
	var sources []string
	for rows.Next() {
		var source string
		if err := rows.Scan(&source); err != nil {
			return err
		}
		sources = append(sources, source)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if len(sources) == 0 {
		return nil
	}
	var lastID int64
	if err = d.history.QueryRowContext(ctx, "SELECT coalesce((SELECT seq FROM sqlite_sequence WHERE name='history_dictionaries'),0)").Scan(&lastID); err != nil {
		return err
	}
	for _, source := range sources {
		if err := ctx.Err(); err != nil {
			return err
		}
		samples, err := d.history.QueryContext(ctx, `SELECT history_json(c.payload) FROM history_contents c JOIN history_items i ON i.id=c.item_id
 WHERE i.source_id=? AND length(c.payload)<=16384 LIMIT 1024`, source)
		if err != nil {
			return err
		}
		var input [][]byte
		total := 0
		for samples.Next() {
			var v []byte
			if err = samples.Scan(&v); err != nil {
				samples.Close()
				return err
			}
			if len(v) < 32 {
				continue
			}
			input = append(input, v)
			total += len(v)
			if total >= 512<<10 {
				break
			}
		}
		samples.Close()
		if err = samples.Err(); err != nil {
			return err
		}
		if total < 128<<10 || len(input) < 32 {
			continue
		}
		lastID++
		data, err := dict.BuildZstdDict(input, dict.Options{HashBytes: 6, MaxDictSize: 32768, ZstdDictID: uint32(lastID), ZstdLevel: zstd.SpeedDefault})
		if err != nil {
			continue
		}
		if err = d.addDictionary(ctx, lastID, source, data); err != nil {
			return err
		}
	}
	return nil
}

func (d *Database) addDictionary(ctx context.Context, id int64, source string, data []byte) error {
	d.writeMu.Lock()
	defer d.writeMu.Unlock()
	if _, err := d.history.ExecContext(ctx, `INSERT INTO history_dictionaries(id,source_id,dictionary)
 SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM history_items WHERE source_id=?)`, id, source, data, source); err != nil {
		return err
	}
	return d.codec.load(d.history)
}
