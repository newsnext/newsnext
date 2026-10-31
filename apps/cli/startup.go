package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"time"

	"github.com/gofrs/flock"
)

func paused(c configuration) error {
	if _, err := os.Stat(filepath.Join(c.Root, "runtime", "desktop", "paused")); err == nil {
		return &rpcError{Message: "NewsNext was stopped. Open the NewsNext app to resume.", Data: map[string]any{"code": "DESKTOP_PAUSED"}}
	} else if !os.IsNotExist(err) {
		return err
	}
	return nil
}
func desktopRequest(ctx context.Context, c configuration, method string) (bool, error) {
	_, err := rpc(ctx, c.Endpoint+".desktop", method, map[string]any{}, nil)
	if err == nil {
		return true, nil
	}
	if unavailable(err) || errors.Is(err, io.EOF) || errors.Is(err, net.ErrClosed) {
		return false, nil
	}
	var remote *rpcError
	if errors.As(err, &remote) && remote.Data["code"] == "RPC_DISCONNECTED" {
		return false, nil
	}
	return false, err
}
func waitDaemon(ctx context.Context, c configuration) (json.RawMessage, error) {
	for {
		check, cancel := context.WithTimeout(ctx, time.Second)
		value, err := rpc(check, c.Endpoint, "status", map[string]any{}, nil)
		cancel()
		if err == nil {
			return value, nil
		}
		if !unavailable(err) && !errors.Is(err, context.DeadlineExceeded) {
			return nil, err
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(50 * time.Millisecond):
		}
	}
}
func ensureDesktop(ctx context.Context, c configuration, mode string) error {
	check := func() (bool, error) {
		probe, cancel := context.WithTimeout(ctx, 20*time.Second)
		defer cancel()
		return desktopRequest(probe, c, mode)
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
	if mode == "background" {
		if err := paused(c); err != nil {
			return err
		}
	}
	directory := filepath.Join(c.Root, "runtime", "desktop")
	if err := os.MkdirAll(directory, 0o700); err != nil {
		return err
	}
	lock := flock.New(filepath.Join(directory, "launch.lock"))
	defer lock.Close()
	for {
		if mode == "background" {
			if err := paused(c); err != nil {
				return err
			}
		}
		locked, err := lock.TryLock()
		if err != nil {
			return err
		}
		if locked {
			break
		}
		if ok, err := check(); ok || err != nil {
			return err
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(50 * time.Millisecond):
		}
	}
	if ok, err := check(); ok || err != nil {
		return err
	}
	if mode == "background" {
		if err := paused(c); err != nil {
			return err
		}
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
	background := "0"
	if mode == "background" {
		background = "1"
	}
	command.Env = replaceEnvironment(map[string]string{"NEWSNEXT_CONFIG_DIR": c.Root, "NEWSNEXT_DESKTOP_BACKGROUND": background, "NEWSNEXT_DESKTOP_DATABASE": c.Database, "NEWSNEXT_DESKTOP_ENDPOINT": c.Endpoint, "NEWSNEXT_DESKTOP_READONLY": "0"})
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
func ensureApp(ctx context.Context, c configuration) error {
	probe, cancel := context.WithTimeout(ctx, time.Second)
	_, err := rpc(probe, c.Endpoint, "status", map[string]any{}, nil)
	cancel()
	if err == nil {
		return nil
	}
	if !unavailable(err) {
		return err
	}
	startup, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	if err := ensureDesktop(startup, c, "background"); err != nil {
		return err
	}
	_, err = waitDaemon(startup, c)
	return err
}
func call(ctx context.Context, c configuration, method string, params any) (json.RawMessage, error) {
	value, err := rpc(ctx, c.Endpoint, method, params, nil)
	if err == nil || !unavailable(err) {
		return value, err
	}
	if err := ensureApp(ctx, c); err != nil {
		return nil, err
	}
	return rpc(ctx, c.Endpoint, method, params, nil)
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
