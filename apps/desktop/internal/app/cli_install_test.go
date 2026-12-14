package app

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestInstallNativeCommand(t *testing.T) {
	root := t.TempDir()
	resources := filepath.Join(root, "App with spaces", "Resources")
	binary := "newsnext"
	if runtime.GOOS == "windows" {
		binary += ".exe"
	}
	source := filepath.Join(resources, "bin", binary)
	if err := os.MkdirAll(filepath.Dir(source), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(source, []byte("native executable"), 0o755); err != nil {
		t.Fatal(err)
	}
	directory := filepath.Join(root, "command line tools")
	if got := installedCommandLineTool(resources, directory); got != "" {
		t.Fatalf("reported an installation before installing: %q", got)
	}
	target, err := installCommandLineTool(resources, directory)
	if err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS == "windows" {
		data, err := os.ReadFile(target)
		if err != nil || !strings.Contains(string(data), source) || strings.Contains(string(data), "bun") {
			t.Fatal("installer does not invoke the native client", err)
		}
	} else {
		a, err := os.Stat(source)
		if err != nil {
			t.Fatal(err)
		}
		b, err := os.Stat(target)
		if err != nil || !os.SameFile(a, b) {
			t.Fatal("installed command does not point to the App's native client", err)
		}
	}
	if again, err := installCommandLineTool(resources, filepath.Dir(target)); err != nil || again != target {
		t.Fatal("reinstall failed", err)
	}
	if got := installedCommandLineTool(resources, directory); got != target {
		t.Fatalf("detected installation = %q, want %q", got, target)
	}
	otherResources := filepath.Join(root, "Other App", "Resources")
	otherSource := filepath.Join(otherResources, "bin", binary)
	if err := os.MkdirAll(filepath.Dir(otherSource), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(otherSource, []byte("other native executable"), 0o755); err != nil {
		t.Fatal(err)
	}
	if got := installedCommandLineTool(otherResources, directory); got != "" {
		t.Fatalf("reported an installation for another App: %q", got)
	}
	if err := os.Remove(source); err != nil {
		t.Fatal(err)
	}
	if got := installedCommandLineTool(resources, directory); got != "" {
		t.Fatalf("reported a stale installation: %q", got)
	}
}
