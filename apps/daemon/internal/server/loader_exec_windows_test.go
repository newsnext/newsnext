package server

import (
	"os"
	"path/filepath"
	"testing"
)

func TestWindowsLoaderCommandExtensions(t *testing.T) {
	scripts, tools := t.TempDir(), t.TempDir()
	t.Setenv("PATH", scripts+";"+tools)
	t.Setenv("PATHEXT", ".CMD;.BAT;.COM;.PS1")
	for _, ext := range []string{".cmd", ".bat", ".ps1", ".com", ".exe.cmd"} {
		if err := os.WriteFile(filepath.Join(scripts, "tool"+ext), nil, 0600); err != nil {
			t.Fatal(err)
		}
		if path, err := loaderCommandPath("tool"+ext, os.Getenv("PATH")); err == nil {
			t.Fatal("Resolved a non-exe", path)
		}
	}
	if path, err := loaderCommandPath("tool", os.Getenv("PATH")); err == nil {
		t.Fatal("Resolved a non-exe from PATHEXT", path)
	}
	exe := filepath.Join(tools, "tool.exe")
	if err := os.WriteFile(exe, nil, 0600); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"tool", "tool.exe"} {
		if path, err := loaderCommandPath(name, os.Getenv("PATH")); err != nil || path != exe {
			t.Fatal(path, err)
		}
	}
}
