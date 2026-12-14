package runtime

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/MoeForge/moego/json"
)

func TestWebDirectory(t *testing.T) {
	resources := t.TempDir()
	external := filepath.Join(t.TempDir(), "web")
	for _, test := range []struct{ configured, want string }{
		{"", filepath.Join(resources, "app", "daemon", "web")},
		{external, external},
	} {
		got, err := WebDirectory(resources, test.configured)
		if err != nil || got != test.want {
			t.Fatalf("Web directory: %q, %v; want %q", got, err, test.want)
		}
	}
	if _, err := WebDirectory(resources, "relative/web"); err == nil {
		t.Fatal("relative paths must not depend on the launch directory")
	}
}

func TestDaemonDirectorySelectsOnlyCompletedSnapshots(t *testing.T) {
	root := t.TempDir()
	write := func(path, value string) {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(value), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write(filepath.Join(root, "build.json"), `{}`)
	if got, err := DaemonDirectory(root); err != nil || got != root {
		t.Fatal(got, err)
	}
	directory := filepath.Join(root, "daemon")
	manifest, _ := json.Marshal(map[string]string{"daemonDirectory": directory})
	write(filepath.Join(root, "build.json"), string(manifest))
	if _, err := DaemonDirectory(root); err == nil {
		t.Fatal("missing snapshot pointer accepted")
	}
	for _, snapshot := range []string{filepath.Join(directory, "snapshot-first"), filepath.Join(directory, "snapshot-next")} {
		pointer, _ := json.Marshal(map[string]string{"resources": snapshot})
		write(filepath.Join(directory, "current.json"), string(pointer))
		if got, err := DaemonDirectory(root); err != nil || got != snapshot {
			t.Fatal(got, err)
		}
	}
	pointer, _ := json.Marshal(map[string]string{"resources": root})
	write(filepath.Join(directory, "current.json"), string(pointer))
	if _, err := DaemonDirectory(root); err == nil {
		t.Fatal("snapshot outside development directory accepted")
	}
}
