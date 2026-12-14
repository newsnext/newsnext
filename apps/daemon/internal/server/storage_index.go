package server

import (
	"database/sql"
	"fmt"
	"strings"
)

// Derived data only. Group by stream and hour so the settings window never
// has to read individual item bodies. The same weights are used for
// incremental updates and subtracting observations protected by offline cards.
const storageHour = 3600000
const observationWeight = "64+octet_length(@.input_hash)"
const searchWeight = "32+octet_length(@.item_key)+octet_length(@.url)+octet_length(@.title_folded)+octet_length(@.text_folded)"

type storageTable struct{ table, owner, weight string }

var storageTables = []storageTable{
	{"history_observations", "dataset_id", observationWeight},
	{"history_search_items", "stream_id", searchWeight},
}

func (t storageTable) delta(row, sign string) string {
	return fmt.Sprintf(`INSERT INTO storage_hours_v1 VALUES('%s',%s.%s,%s.observed_at/%d,%s(%s))
 ON CONFLICT(kind,owner,hour) DO UPDATE SET weight=weight+excluded.weight;`,
		t.table, row, t.owner, row, storageHour, sign, strings.ReplaceAll(t.weight, "@", row))
}

func createStorageTriggers(tx *sql.Tx) error {
	for _, t := range storageTables {
		plus, minus := t.delta("new", "+"), t.delta("old", "-")
		minus += fmt.Sprintf("DELETE FROM storage_hours_v1 WHERE kind='%s' AND owner=old.%s AND hour=old.observed_at/%d AND weight=0;", t.table, t.owner, storageHour)
		for op, body := range map[string]string{"insert": plus, "delete": minus, "update": minus + plus} {
			statement := fmt.Sprintf("CREATE TRIGGER storage_v1_%s_%s AFTER %s ON %s BEGIN %s END", t.table, op, op, t.table, body)
			if _, err := tx.Exec(statement); err != nil {
				return err
			}
		}
	}
	return nil
}
