//go:build !windows

package app

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
)

func TestBrowserDiagnosticsRefresh(t *testing.T) {
	resources := t.TempDir()
	if err := os.Mkdir(filepath.Join(resources, "bin"), 0700); err != nil {
		t.Fatal(err)
	}
	report := filepath.Join(resources, "report")
	t.Setenv("NEWSNEXT_TEST_REPORT", report)
	if err := os.WriteFile(bundledCLI(resources), []byte(`#!/bin/sh
[ "$*" = "doctor --json" ] || exit 1
cat "$NEWSNEXT_TEST_REPORT"
`), 0755); err != nil {
		t.Fatal(err)
	}
	tester := ui.NewTester(func() { ui.Column().Children(func() { browserDiagnostics(resources, testBrowserShell{}) }) }, 520, 460)
	defer tester.Close()
	waitFor := func(label string) {
		t.Helper()
		deadline := time.Now().Add(2 * time.Second)
		for !tester.HasText(label) {
			if time.Now().After(deadline) {
				t.Fatalf("missing %s", label)
			}
			time.Sleep(time.Millisecond)
			tester.Frame()
		}
	}
	check := func(data string) {
		t.Helper()
		if err := os.WriteFile(report, []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
		if err := tester.Click(settingsText("browserRecheck")); err != nil {
			t.Fatal(err)
		}
		tester.Frame()
	}
	waitFor(settingsText("browserStatusUnavailable"))
	check(`{"nativeHosts":[{"browser":"chrome","present":true},{"browser":"arc","supported":false},{"browser":"firefox"},{"browser":"edge"},{"browser":"chromium"},{"browser":"quark"}]}`)
	waitFor("Google Chrome")
	waitFor(settingsText("bridgeInvalid"))
	waitFor("Quark")
	for _, name := range []string{"Arc", "Chromium", "Microsoft Edge", "Firefox"} {
		if tester.HasText(name) {
			t.Fatalf("unexpected browser %s", name)
		}
	}
	check(`{"nativeHosts":[{"browser":"firefox","present":true,"valid":true}]}`)
	waitFor(settingsText("noDetectedBrowsers"))
	if tester.HasText("Google Chrome") {
		t.Fatal("stale browser")
	}
}

type testBrowserShell struct{}

func (testBrowserShell) InstalledApps() ([]mygo.InstalledApp, error) {
	return []mygo.InstalledApp{{Path: "/Applications/Google Chrome.app"}, {Name: "夸克", ID: "com.quark.desktop", Path: "/Quark.app"}, {Name: "Arc", Path: "/Arc.app"}, {Name: "Firefox Developer Edition", Path: "/Firefox Developer Edition.app"}}, nil
}
func (testBrowserShell) FileIcon(path string, size int) ([]byte, error) {
	if path == "/Quark.app" {
		return nil, os.ErrNotExist
	}
	return appIcons[0].PNG, nil
}
