package cli

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"

	daemonruntime "newsnext/server/runtime"
)

func runInstallSkillCommand(args arguments, output io.Writer) error {
	directory, err := skillDirectory()
	if err != nil {
		return err
	}
	home := ""
	if len(args.Positionals) == 0 {
		home, err = os.UserHomeDir()
		if err != nil {
			return err
		}
	}
	installed, err := installSkills(directory, home, args.Positionals, args.Flags["force"])
	if err != nil {
		return err
	}
	for _, destination := range installed {
		if _, err := fmt.Fprintf(output, "Installed newsnext-sdk to %s\n", destination); err != nil {
			return err
		}
	}
	return nil
}

func installSkills(source, home string, directories []string, force bool) ([]string, error) {
	if len(directories) == 0 {
		directories = []string{filepath.Join(home, ".agents", "skills"), filepath.Join(home, ".claude", "skills")}
	}
	installed := make([]string, 0, len(directories))
	for _, directory := range directories {
		destination, err := installSkill(source, directory, force)
		if err != nil {
			return nil, err
		}
		installed = append(installed, destination)
	}
	return installed, nil
}

func installSkill(source, directory string, force bool) (string, error) {
	source, err := daemonruntime.CanonicalPath(source)
	if err != nil {
		return "", err
	}
	if info, err := os.Stat(filepath.Join(source, "SKILL.md")); err != nil || !info.Mode().IsRegular() {
		return "", fmt.Errorf("the source skill is missing SKILL.md")
	}
	directory, err = daemonruntime.CanonicalPath(directory)
	if err != nil {
		return "", err
	}
	destination := filepath.Join(directory, "newsnext-sdk")
	for _, paths := range [][2]string{{source, destination}, {destination, source}} {
		relative, err := filepath.Rel(paths[0], paths[1])
		if err == nil && filepath.IsLocal(relative) {
			return "", fmt.Errorf("the installation directory must not overlap the source skill")
		}
	}
	previous, err := os.Lstat(destination)
	if err != nil && !os.IsNotExist(err) {
		return "", err
	}
	if previous != nil {
		if previous.Mode()&os.ModeSymlink == 0 {
			return "", fmt.Errorf("the destination is not a symlink: %s", destination)
		}
		if target, err := filepath.EvalSymlinks(destination); err == nil && target == source {
			return destination, nil
		}
		if !force {
			return "", fmt.Errorf("a skill already exists at %s; use --force to replace it", destination)
		}
	}
	if err := os.MkdirAll(directory, 0o755); err != nil {
		return "", err
	}
	staging, err := os.MkdirTemp(directory, ".newsnext-sdk-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(staging)
	prepared := filepath.Join(staging, "skill")
	if err := os.Symlink(source, prepared); err != nil {
		return "", err
	}
	// Windows cannot rename over an existing directory symlink.
	if previous != nil && runtime.GOOS == "windows" {
		if err := os.Remove(destination); err != nil {
			return "", err
		}
	}
	if err := os.Rename(prepared, destination); err != nil {
		return "", err
	}
	return destination, nil
}

func skillDirectory() (string, error) {
	executable, err := executablePath()
	if err != nil {
		return "", err
	}
	directory := filepath.Join(filepath.Dir(executable), "skills", "newsnext-sdk")
	if _, err := os.Stat(filepath.Join(directory, "SKILL.md")); err == nil {
		return directory, nil
	}
	// go run installs this checkout's guide; built clients use -trimpath and ship it beside the binary.
	if _, source, _, ok := runtime.Caller(0); ok && filepath.IsAbs(source) {
		directory = filepath.Clean(filepath.Join(filepath.Dir(source), "../../../skills/newsnext-sdk"))
		if _, err := os.Stat(filepath.Join(directory, "SKILL.md")); err == nil {
			return directory, nil
		}
	}
	return "", fmt.Errorf("the NewsNext skill is missing; rebuild or reinstall the CLI")
}
