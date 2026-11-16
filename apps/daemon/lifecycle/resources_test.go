package lifecycle

import (
	"path/filepath"
	"testing"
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
