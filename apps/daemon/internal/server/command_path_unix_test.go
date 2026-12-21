//go:build !windows

package server

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func shellHome(t *testing.T, shell string) string {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("ZDOTDIR", home)
	t.Setenv("XDG_CONFIG_HOME", home)
	t.Setenv("SHELL", shell)
	t.Setenv("PATH", "/usr/bin:/bin")
	return home
}

func writeShellFixture(t *testing.T, path, value string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(value), 0700); err != nil {
		t.Fatal(err)
	}
}

func TestCommandPathLoginShell(t *testing.T) {
	for _, shell := range []string{"/bin/zsh", "/bin/bash"} {
		t.Run(filepath.Base(shell), func(t *testing.T) {
			if _, err := os.Stat(shell); os.IsNotExist(err) {
				t.Skip("Shell unavailable")
			}
			home := shellHome(t, shell)
			if shell == "/bin/zsh" {
				writeShellFixture(t, filepath.Join(home, ".zprofile"), `export PATH="$HOME/login:/bin"`)
				writeShellFixture(t, filepath.Join(home, ".zshrc"), `export PATH="$HOME/tool kit:.:relative::$PATH"`)
			} else {
				writeShellFixture(t, filepath.Join(home, ".bash_profile"), `case $- in *i*) export PATH="$HOME/tool kit:.:relative::$HOME/login:/bin";; esac`)
			}
			want := filepath.Join(home, "tool kit") + ":" + filepath.Join(home, "login") + ":/bin"
			if got := loginShellPath(t.Context(), 2*time.Second); got != want {
				t.Fatalf("Got %q, want %q", got, want)
			}
		})
	}
}

func TestCommandPathDoctorAndWidget(t *testing.T) {
	app := browserTestApp(t)
	ctx := t.Context()
	home := shellHome(t, "")
	bin := filepath.Join(home, "tool kit")
	if err := os.Mkdir(bin, 0700); err != nil {
		t.Fatal(err)
	}
	shell := filepath.Join(home, "shell")
	t.Setenv("SHELL", shell)
	writeShellFixture(t, shell, `#!/bin/sh
[ "$1" = -ilc ] && [ "$#" = 2 ] || exit 1
echo run >> "$HOME/starts"
printf 'startup banner'
export PATH="$HOME/tool kit:/bin" PROFILE_SECRET=private
/bin/sh -c "$2"
printf 'logout banner'
`)
	tool := filepath.Join(bin, "inspect-tool")
	writeShellFixture(t, tool, `#!/bin/sh
printf '%s|%s|%s' "$PATH" "$PROFILE_SECRET" "$1"
`)
	if items, err := app.commandDiagnostics(ctx); err != nil || len(items) != 0 {
		t.Fatal(items, err)
	}
	rules := []any{Object{"command": "inspect-tool", "args": []any{"$(echo literal)"}}}
	dir := filepath.Join(app.Config.Widgets, "inspect")
	if err := writePrivate(filepath.Join(dir, "widget.json"), Object{
		"title": "Inspect", "loader": Object{"type": "custom", "load": "./index.js#load"}, "exec": rules,
	}); err != nil {
		t.Fatal(err)
	}
	writeShellFixture(t, filepath.Join(dir, "index.js"), `export const load = (_,ctx) => ctx.exec("inspect-tool", ["$(echo literal)"])`)
	denied := loaderCommands{rules: rules, paths: &app.commandPaths}
	if _, err := denied.execute(ctx, "inspect-tool", []any{}); err == nil || errorValue(err).Code != "FORBIDDEN" {
		t.Fatal(err)
	}
	starts := filepath.Join(home, "starts")
	if _, err := os.Stat(starts); !os.IsNotExist(err) {
		t.Fatal("Probe ran without an authorized request")
	}
	items, err := app.commandDiagnostics(ctx)
	if err != nil || len(items) != 1 || items[0]["path"] != tool {
		t.Fatal(items, err)
	}
	got, err := app.Call(ctx, "widgets.data", Object{"widgetId": "inspect"})
	if err != nil || object(object(got)["data"])["stdout"] != bin+":/bin||$(echo literal)" {
		t.Fatal(got, err)
	}
	if runs, err := os.ReadFile(starts); err != nil || string(runs) != "run\n" || os.Getenv("PATH") != "/usr/bin:/bin" {
		t.Fatal("Probe must run once and leave the host environment unchanged", string(runs), err)
	}
}

func TestCommandPathFallback(t *testing.T) {
	home := shellHome(t, "")
	shell := filepath.Join(home, "shell")
	for _, body := range []string{
		"exit 1", "echo /unframed", `export PATH=.:relative; /bin/sh -c "$2"`,
		`export PATH=/invalid; /bin/sh -c "$2"; exit 1`, "exec /bin/sleep 10",
	} {
		t.Run(body, func(t *testing.T) {
			writeShellFixture(t, shell, "#!/bin/sh\n"+body+"\n")
			t.Setenv("SHELL", shell)
			started := time.Now()
			if got := loginShellPath(t.Context(), 150*time.Millisecond); got != os.Getenv("PATH") || time.Since(started) > 2*time.Second {
				t.Fatalf("Unexpected fallback %q after %s", got, time.Since(started))
			}
		})
	}
}

func TestCommandPathConcurrentCallers(t *testing.T) {
	home := shellHome(t, "")
	shell := filepath.Join(home, "shell")
	t.Setenv("SHELL", shell)
	writeShellFixture(t, shell, `#!/bin/sh
echo run >> "$HOME/starts"
while [ ! -f "$HOME/ready" ]; do /bin/sleep 0.01; done
export PATH=/resolved
exec /bin/sh -c "$2"
`)
	lifetime, stop := context.WithCancel(t.Context())
	cache := commandPathCache{lifetime: lifetime}
	t.Cleanup(func() { stop(); cache.pending.wait() })
	first, cancel := context.WithCancel(lifetime)
	defer cancel()
	aborted := make(chan error, 1)
	go func() { _, err := cache.get(first); aborted <- err }()
	waitForSharedWaiters(t, &cache.pending, "PATH", 1)
	done := make(chan string, 1)
	go func() { value, _ := cache.get(lifetime); done <- value }()
	waitForSharedWaiters(t, &cache.pending, "PATH", 2)
	cancel()
	if err := <-aborted; !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	writeShellFixture(t, filepath.Join(home, "ready"), "")
	if got := <-done; got != "/resolved" {
		t.Fatal(got)
	}
	if runs, err := os.ReadFile(filepath.Join(home, "starts")); err != nil || string(runs) != "run\n" {
		t.Fatal(string(runs), err)
	}
}
