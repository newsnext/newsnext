package app

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

func bundledCLI(resources string) string {
	name := "newsnext"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	return filepath.Join(resources, "bin", name)
}

func commandLineToolPaths(resources, directory string) (source, target string, err error) {
	if directory == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", "", err
		}
		directory = filepath.Join(home, ".local", "bin")
	}
	name := "newsnext"
	if runtime.GOOS == "windows" {
		name += ".cmd"
	}
	return bundledCLI(resources), filepath.Join(directory, name), nil
}

func windowsCLICommand(source string) string {
	return fmt.Sprintf("@echo off\r\n\"%s\" %%*\r\n", strings.ReplaceAll(source, "%", "%%"))
}

func installedCommandLineTool(resources, directory string) string {
	source, target, err := commandLineToolPaths(resources, directory)
	if err != nil {
		return ""
	}
	binary, err := os.Stat(source)
	if err != nil || !binary.Mode().IsRegular() {
		return ""
	}
	installed, err := os.Stat(target)
	if err != nil || !installed.Mode().IsRegular() {
		return ""
	}
	if runtime.GOOS == "windows" {
		command := windowsCLICommand(source)
		if installed.Size() != int64(len(command)) {
			return ""
		}
		data, err := os.ReadFile(target)
		if err == nil && string(data) == command {
			return target
		}
	} else if binary.Mode().Perm()&0o111 != 0 && os.SameFile(binary, installed) {
		return target
	}
	return ""
}

// The installed command invokes the standalone Go client directly.
func installCommandLineTool(resources, directory string) (string, error) {
	source, target, err := commandLineToolPaths(resources, directory)
	if err != nil {
		return "", err
	}
	if _, err := os.Stat(source); err != nil {
		return "", err
	}
	directory = filepath.Dir(target)
	if err := os.MkdirAll(directory, 0o755); err != nil {
		return "", err
	}
	temporary, err := os.CreateTemp(directory, ".newsnext-*")
	if err != nil {
		return "", err
	}
	path := temporary.Name()
	if err := temporary.Close(); err != nil {
		return "", err
	}
	defer os.Remove(path)
	if runtime.GOOS == "windows" {
		if err := os.WriteFile(path, []byte(windowsCLICommand(source)), 0o755); err != nil {
			return "", err
		}
	} else {
		if err := os.Remove(path); err != nil {
			return "", err
		}
		if err := os.Symlink(source, path); err != nil {
			return "", err
		}
	}
	if err := os.Rename(path, target); err != nil {
		return "", err
	}
	return target, nil
}
