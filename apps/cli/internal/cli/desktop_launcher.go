package cli

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"time"

	"newsnext/cli/internal/ipc"
)

func openDesktop(ctx context.Context, c configuration) (bool, error) {
	_, err := ipc.Call(ctx, c.Endpoint+".desktop", "open", map[string]any{})
	if err == nil {
		return true, nil
	}
	if ipc.Unavailable(err) || errors.Is(err, io.EOF) || errors.Is(err, net.ErrClosed) {
		return false, nil
	}
	var remote *ipc.RemoteError
	if errors.As(err, &remote) && remote.Data["code"] == "RPC_DISCONNECTED" {
		return false, nil
	}
	return false, err
}
func ensureDesktop(ctx context.Context, c configuration) error {
	check := func() (bool, error) {
		probe, cancel := context.WithTimeout(ctx, 20*time.Second)
		defer cancel()
		return openDesktop(probe, c)
	}
	if ok, err := check(); ok || err != nil {
		return err
	}
	if c.Resources == "" || c.Build.Launcher == "" {
		return errors.New("NewsNext App is unavailable. Open or build the desktop App first.")
	}
	if c.Build.Production != c.Production {
		return errors.New("Open the NewsNext App matching the requested development or production identity")
	}
	if err := os.MkdirAll(c.Logs, 0o700); err != nil {
		return err
	}
	path := filepath.Join(c.Logs, "desktop.log")
	log, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer log.Close()
	launcher := filepath.Clean(filepath.Join(c.Resources, c.Build.Launcher))
	command := exec.Command(launcher)
	command.Dir = filepath.Dir(launcher)
	command.Stdout = log
	command.Stderr = log
	command.Env = replaceEnvironment(map[string]string{"NEWSNEXT_CONFIG_DIR": c.Root, "NEWSNEXT_DESKTOP_BACKGROUND": "0", "NEWSNEXT_DESKTOP_DATABASE": c.Database, "NEWSNEXT_DESKTOP_ENDPOINT": c.Endpoint, "NEWSNEXT_DESKTOP_READONLY": "0"})
	detach(command)
	if err := command.Start(); err != nil {
		return err
	}
	finished := make(chan error, 1)
	go func() { finished <- command.Wait() }()
	for {
		if ok, err := check(); ok || err != nil {
			return err
		}
		select {
		case err := <-finished:
			if err != nil {
				return fmt.Errorf("Desktop startup failed; see %s: %w", path, err)
			}
			finished = nil
		case <-ctx.Done():
			return fmt.Errorf("Desktop startup timed out; see %s: %w", path, ctx.Err())
		case <-time.After(50 * time.Millisecond):
		}
	}
}
func replaceEnvironment(values map[string]string) []string {
	env := os.Environ()
	for key, value := range values {
		prefix := key + "="
		filtered := env[:0]
		for _, entry := range env {
			if len(entry) < len(prefix) || entry[:len(prefix)] != prefix {
				filtered = append(filtered, entry)
			}
		}
		env = append(filtered, prefix+value)
	}
	return env
}
