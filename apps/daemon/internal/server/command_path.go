package server

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"time"
)

// One lazy lookup per daemon. Share the work across exec and doctor, while
// allowing each caller to stop waiting independently.
type commandPathCache struct {
	lifetime context.Context
	pending  sharedWork[string]
	cached   atomic.Pointer[string]
}

func (p *commandPathCache) get(ctx context.Context) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if p == nil || p.lifetime == nil || runtime.GOOS == "windows" {
		return os.Getenv("PATH"), nil
	}
	if path := p.cached.Load(); path != nil {
		return *path, nil
	}
	return p.pending.do(ctx, p.lifetime, "PATH", func(ctx context.Context) (string, error) {
		if path := p.cached.Load(); path != nil {
			return *path, nil
		}
		path := loginShellPath(ctx, 2*time.Second)
		if err := ctx.Err(); err != nil {
			return "", err
		}
		p.cached.Store(&path)
		return path, nil
	})
}

// The shell receives only a fixed probe, never a manifest name or arguments.
// NUL delimiters keep banners and other startup output out of the search path.
func loginShellPath(parent context.Context, timeout time.Duration) string {
	inherited := os.Getenv("PATH")
	shell := os.Getenv("SHELL")
	home, err := os.UserHomeDir()
	if err != nil || !filepath.IsAbs(home) || !filepath.IsAbs(shell) {
		return inherited
	}
	ctx, cancel := context.WithTimeout(parent, timeout)
	defer cancel()
	env := append(commandEnvironment(inherited), "SHELL="+shell, "TERM=dumb", "HISTFILE="+os.DevNull)
	if name, ok := os.LookupEnv("LOGNAME"); ok {
		env = append(env, "LOGNAME="+name)
	}
	if dir, ok := os.LookupEnv("ZDOTDIR"); ok && filepath.IsAbs(dir) {
		env = append(env, "ZDOTDIR="+dir)
	}
	cmd := loaderCommand{
		path: shell, dir: home, env: env,
		args: []string{"-ilc", `printf '\000newsnext-path\000%s\000' "$PATH"`},
	}
	output, err := cmd.output(ctx, cancel)
	if err != nil || output.exitCode != 0 {
		return inherited
	}
	_, tail, ok := bytes.Cut(output.stdout, []byte("\x00newsnext-path\x00"))
	if !ok {
		return inherited
	}
	value, _, ok := bytes.Cut(tail, []byte{0})
	if !ok {
		return inherited
	}
	var dirs []string
	for _, dir := range filepath.SplitList(string(value)) {
		if filepath.IsAbs(dir) {
			dirs = append(dirs, dir)
		}
	}
	if len(dirs) == 0 {
		return inherited
	}
	return strings.Join(dirs, string(os.PathListSeparator))
}
