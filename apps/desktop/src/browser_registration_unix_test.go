//go:build !windows

package main

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/egoist/mygo"
)

func TestDevelopmentRefreshesBundledBrowserRegistrations(t *testing.T) {
	resources := t.TempDir()
	bin := filepath.Join(resources, "bin")
	if err := os.Mkdir(bin, 0o700); err != nil {
		t.Fatal(err)
	}
	marker := filepath.Join(resources, "arguments")
	t.Setenv("NEWSNEXT_TEST_HOST_ARGUMENTS", marker)
	if err := os.WriteFile(filepath.Join(bin, "newsnext"), []byte("#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$NEWSNEXT_TEST_HOST_ARGUMENTS\"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("MYGO_DEV", "")
	t.Setenv("MYGO_ENV", "production")
	if err := refreshDevelopmentBrowserHosts(context.Background(), resources); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(marker); !os.IsNotExist(err) {
		t.Fatal("packaged startup ran development registration", err)
	}
	t.Setenv("MYGO_ENV", "development")
	if err := refreshDevelopmentBrowserHosts(context.Background(), resources); err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(marker); err != nil || string(data) != "install-native-host\n--registered\n" {
		t.Fatalf("unexpected bundled registration: %s %v", data, err)
	}
}

func TestDevelopmentRegistrationReportsFailuresAndCancellation(t *testing.T) {
	t.Setenv("MYGO_DEV", "")
	t.Setenv("MYGO_ENV", "development")
	resources := t.TempDir()
	if err := os.Mkdir(filepath.Join(resources, "bin"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(resources, "bin/newsnext"), []byte("#!/bin/sh\necho registration-failed >&2\nexit 1\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := refreshDevelopmentBrowserHosts(context.Background(), resources); err == nil || !strings.Contains(err.Error(), "registration-failed") {
		t.Fatal("lost registration diagnostics", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := refreshDevelopmentBrowserHosts(ctx, resources); err == nil {
		t.Fatal("ignored shutdown cancellation")
	}
}

func TestDevelopmentRegistrationAfterFrameworkInitialization(t *testing.T) {
	const marker = "NEWSNEXT_TEST_MYGO_INITIALIZATION"
	if os.Getenv(marker) == "1" {
		if os.Getenv("MYGO_DEV") != "" || !mygo.IsDev() {
			t.Fatal("expected MyGo to consume its launch marker and retain development mode")
		}
		if err := refreshDevelopmentBrowserHosts(context.Background(), os.Getenv("NEWSNEXT_TEST_HOST_RESOURCES")); err != nil {
			t.Fatal(err)
		}
		return
	}
	resources := t.TempDir()
	if err := os.Mkdir(filepath.Join(resources, "bin"), 0o700); err != nil {
		t.Fatal(err)
	}
	arguments := filepath.Join(resources, "arguments")
	if err := os.WriteFile(filepath.Join(resources, "bin/newsnext"), []byte("#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$NEWSNEXT_TEST_HOST_ARGUMENTS\"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	executable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	command := exec.Command(executable, "-test.run=^TestDevelopmentRegistrationAfterFrameworkInitialization$")
	command.Env = append(os.Environ(), marker+"=1", "MYGO_DEV=1", "MYGO_ENV=development", "NEWSNEXT_TEST_HOST_RESOURCES="+resources, "NEWSNEXT_TEST_HOST_ARGUMENTS="+arguments)
	if output, err := command.CombinedOutput(); err != nil {
		t.Fatalf("development startup check: %v\n%s", err, output)
	}
	if data, err := os.ReadFile(arguments); err != nil || string(data) != "install-native-host\n--registered\n" {
		t.Fatalf("development registration was skipped after framework initialization: %s %v", data, err)
	}
}
