package runtime

import (
	"os"
	"path/filepath"
	"testing"
)

func TestIPCNameScopesRootAndDatabase(t *testing.T) {
	home := t.TempDir()
	standard := filepath.Join(home, "standard")
	if err := os.Mkdir(standard, 0o700); err != nil {
		t.Fatal(err)
	}
	name := func(root, database string) string {
		t.Helper()
		result, err := IPCName("test", home, standard, root, database)
		if err != nil {
			t.Fatal(err)
		}
		return result
	}
	db := DefaultDatabase(standard)
	base := name(standard, db)
	resolved, err := CanonicalPath(standard)
	if err != nil {
		t.Fatal(err)
	}
	other := filepath.Join(home, "other")
	resolvedOther, err := CanonicalPath(other)
	if err != nil {
		t.Fatal(err)
	}
	byRoot, byDB := name(other, db), name(standard, DefaultDatabase(other))
	if want := base + "." + IPCIdentitySuffix([]string{DefaultDatabase(resolved), resolvedOther}); byRoot != want {
		t.Fatalf("custom root: %s != %s", byRoot, want)
	}
	if base == byRoot || base == byDB || byRoot == byDB {
		t.Fatalf("overlapping IPC names: %s %s %s", base, byRoot, byDB)
	}
	alias := filepath.Join(home, "alias")
	if err := os.Symlink(standard, alias); err != nil {
		t.Skip(err)
	}
	if got := name(alias, DefaultDatabase(alias)); got != base {
		t.Fatalf("alias: %s != %s", got, base)
	}
}
