package main

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

// The installed command invokes the standalone Go client directly.
func installCommandLineTool(resources, directory string) (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	if directory == "" {
		directory = filepath.Join(home, ".local", "bin")
	}
	name := "newsnext"
	binary := name
	if runtime.GOOS == "windows" {
		binary += ".exe"
		name += ".cmd"
	}
	source := filepath.Join(resources, "bin", binary)
	if _, err := os.Stat(source); err != nil {
		return "", err
	}
	if err := os.MkdirAll(directory, 0o755); err != nil {
		return "", err
	}
	target := filepath.Join(directory, name)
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
		command := fmt.Sprintf("@echo off\r\n\"%s\" %%*\r\n", strings.ReplaceAll(source, "%", "%%"))
		if err := os.WriteFile(path, []byte(command), 0o755); err != nil {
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
