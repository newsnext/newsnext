package cli

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	daemonruntime "newsnext/server/runtime"
)

func TestSkillInstallationAndReplacement(t *testing.T) {
	root := t.TempDir()
	source := filepath.Join(root, "source", "newsnext-sdk")
	if err := os.MkdirAll(filepath.Join(source, "references", "examples"), 0o700); err != nil {
		t.Fatal(err)
	}
	files := map[string]string{"SKILL.md": "Guide", "references/sdk.md": "SDK", "references/examples/demo.mjs": "export default {}"}
	for path, contents := range files {
		if err := os.WriteFile(filepath.Join(source, path), []byte(contents), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	directory := filepath.Join(root, "agent", "skills")
	destination, err := installSkill(source, directory, false)
	if err != nil {
		t.Fatalf("installation: %s, %v", destination, err)
	}
	parent, err := daemonruntime.CanonicalPath(directory)
	expected := filepath.Join(parent, "newsnext-sdk")
	if err != nil || destination != expected {
		t.Fatalf("installation path: %s, expected %s, %v", destination, expected, err)
	}
	if info, err := os.Lstat(destination); err != nil || info.Mode()&os.ModeSymlink == 0 {
		t.Fatalf("installation is not a symlink: %v, %v", info, err)
	}
	if _, err := installSkill(source, directory, false); err != nil {
		t.Fatalf("repeated installation of the same link failed: %v", err)
	}
	for path, contents := range files {
		if data, err := os.ReadFile(filepath.Join(destination, path)); err != nil || string(data) != contents {
			t.Fatalf("missing installed resource %s: %s, %v", path, data, err)
		}
	}
	guide := filepath.Join(destination, "SKILL.md")
	unrelated := filepath.Join(directory, "another-skill.md")
	other := filepath.Join(root, "other-skill")
	if err := os.Mkdir(other, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(other, "SKILL.md"), []byte("Local content"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(destination); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(other, destination); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(unrelated, []byte("Local content"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := installSkill(source, directory, false); err == nil {
		t.Fatal("replaced an existing skill without --force")
	}
	if data, err := os.ReadFile(guide); err != nil || string(data) != "Local content" {
		t.Fatalf("modified existing guide: %s, %v", data, err)
	}
	if _, err := installSkill(source, directory, true); err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(guide); err != nil || string(data) != files["SKILL.md"] {
		t.Fatalf("failed to update guide: %s, %v", data, err)
	}
	if data, err := os.ReadFile(filepath.Join(other, "SKILL.md")); err != nil || string(data) != "Local content" {
		t.Fatalf("changed the old link's target: %s, %v", data, err)
	}
	if data, err := os.ReadFile(unrelated); err != nil || string(data) != "Local content" {
		t.Fatalf("changed an unrelated skill: %s, %v", data, err)
	}
	files["SKILL.md"] = "Updated guide"
	if err := os.WriteFile(filepath.Join(source, "SKILL.md"), []byte(files["SKILL.md"]), 0o600); err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(guide); err != nil || string(data) != files["SKILL.md"] {
		t.Fatalf("source updates did not reach the installed link: %s, %v", data, err)
	}
	for _, overlap := range []string{filepath.Dir(source), source} {
		if _, err := installSkill(source, overlap, true); err == nil {
			t.Fatalf("allowed source overlap at %s", overlap)
		}
	}
	if _, err := installSkill(filepath.Join(root, "missing-source"), directory, true); err == nil {
		t.Fatal("installed a missing source")
	}
	if data, err := os.ReadFile(guide); err != nil || string(data) != files["SKILL.md"] {
		t.Fatalf("failed installation changed existing guide: %s, %v", data, err)
	}
	if entries, err := os.ReadDir(directory); err != nil || len(entries) != 2 {
		t.Fatalf("left temporary installation files: %v, %v", entries, err)
	}
	if err := os.Remove(destination); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(destination, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(guide, []byte("User guide"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := installSkill(source, directory, true); err == nil {
		t.Fatal("replaced a real directory with --force")
	}
	if data, err := os.ReadFile(guide); err != nil || string(data) != "User guide" {
		t.Fatalf("changed an existing real directory: %s, %v", data, err)
	}
}

func TestDefaultSkillInstallationsAndCustomDirectory(t *testing.T) {
	root := t.TempDir()
	source := filepath.Join(root, "source")
	if err := os.MkdirAll(source, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(source, "SKILL.md"), []byte("Guide"), 0o600); err != nil {
		t.Fatal(err)
	}
	other := filepath.Join(root, "old-source")
	if err := os.Mkdir(other, 0o700); err != nil {
		t.Fatal(err)
	}
	home := filepath.Join(root, "user")
	installed, err := installSkills(source, home, nil, false)
	if err != nil {
		t.Fatal(err)
	}
	for _, agent := range []string{".agents", ".claude"} {
		guide := filepath.Join(home, agent, "skills", "newsnext-sdk", "SKILL.md")
		if info, err := os.Lstat(filepath.Dir(guide)); err != nil || info.Mode()&os.ModeSymlink == 0 {
			t.Fatalf("%s installation is not a symlink: %v, %v", agent, info, err)
		}
		if data, err := os.ReadFile(guide); err != nil || string(data) != "Guide" {
			t.Fatalf("missing %s installation: %s, %v", agent, data, err)
		}
		if !strings.Contains(strings.Join(installed, "\n"), agent) {
			t.Fatalf("did not report %s installation: %s", agent, installed)
		}
		if err := os.Remove(filepath.Dir(guide)); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(other, filepath.Dir(guide)); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := installSkills(source, home, nil, true); err != nil {
		t.Fatal(err)
	}
	for _, agent := range []string{".agents", ".claude"} {
		if data, err := os.ReadFile(filepath.Join(home, agent, "skills", "newsnext-sdk", "SKILL.md")); err != nil || string(data) != "Guide" {
			t.Fatalf("failed to update %s installation: %s, %v", agent, data, err)
		}
	}
	unusedHome := filepath.Join(root, "unused-user")
	custom := filepath.Join(root, "custom")
	if _, err := installSkills(source, unusedHome, []string{custom}, false); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(custom, "newsnext-sdk", "SKILL.md")); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(unusedHome); !os.IsNotExist(err) {
		t.Fatalf("created default directories during a custom installation: %v", err)
	}
}
