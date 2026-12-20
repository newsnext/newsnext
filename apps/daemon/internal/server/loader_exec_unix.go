//go:build !windows

package server

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"syscall"
)

func (c loaderCommand) run(ctx context.Context, stdout, stderr *os.File) (int, error) {
	cmd := exec.CommandContext(ctx, c.path, c.args...)
	cmd.Dir, cmd.Env, cmd.Stdout, cmd.Stderr = c.dir, c.env, stdout, stderr
	// A new session also gives the process its own group. In particular, a
	// login shell must never take over the terminal that started the daemon.
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
	if err := cmd.Start(); err != nil {
		return 0, err
	}
	err := cmd.Wait()
	// The leader can return while children are still using the private directory.
	_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
	var exit *exec.ExitError
	if err != nil && !errors.As(err, &exit) {
		return 0, err
	}
	return cmd.ProcessState.ExitCode(), nil
}
