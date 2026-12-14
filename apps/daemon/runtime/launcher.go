package runtime

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"newsnext/server/client"
	"newsnext/server/protocol"
	"os"
	"os/exec"
	"path/filepath"
	goruntime "runtime"
	"time"

	"github.com/MoeForge/moego/json"
)

type LaunchOptions struct {
	Root, Database, Endpoint, Resources string
	Start, Restart, Readonly, Resume    bool
	CLI                                 bool
}

func Ensure(ctx context.Context, o LaunchOptions, notify func(string, json.RawMessage)) (*client.Client, protocol.Info, error) {
	if ctx.Err() != nil {
		return nil, protocol.Info{}, ctx.Err()
	}
	if o.Root == "" {
		return nil, protocol.Info{}, errors.New("server configuration directory is required")
	}
	// A server paused explicitly stays stopped for background requests.
	if o.Resume {
		if err := os.Remove(PausePath(o.Root)); err != nil && !os.IsNotExist(err) {
			return nil, protocol.Info{}, err
		}
	}
	absolute, err := filepath.Abs(o.Root)
	if err != nil {
		return nil, protocol.Info{}, err
	}
	o.Root = absolute
	existing, info, err := connectLifecycle(ctx, o.Root, notify)
	if errors.Is(err, ErrProtocol) || errors.Is(err, errServerIdentity) {
		return nil, info, err
	}
	checkProtocol := checkDesktopProtocol
	if o.CLI {
		checkProtocol = CheckCLIProtocol
	}
	validate := func(info protocol.Info) error {
		if o.Database != "" {
			expected, e := filepath.EvalSymlinks(o.Database)
			actual, a := filepath.EvalSymlinks(info.Database)
			if e != nil || a != nil || expected != actual {
				return errors.New("server database mismatch")
			}
		}
		if o.Endpoint != "" && info.Endpoint != o.Endpoint {
			return errors.New("server endpoint mismatch")
		}
		return nil
	}
	if existing != nil {
		if err := checkProtocol(info); err != nil && (!o.Restart || !o.Start || o.Resources == "") {
			existing.Close()
			return nil, info, err
		}
		if e := validate(info); e != nil {
			existing.Close()
			return nil, info, e
		}
		if !o.Restart {
			return existing, info, nil
		}
		defer existing.Close()
		if o.Resources == "" {
			o.Resources = info.Resources
		}
	}
	if !o.Start {
		if existing != nil {
			err = errors.New("restarting the server requires startup to be enabled")
		}
		return nil, protocol.Info{}, err
	}
	if _, paused := os.Stat(PausePath(o.Root)); paused == nil {
		return nil, protocol.Info{}, errors.New("server is stopped; start it explicitly")
	} else if !os.IsNotExist(paused) {
		return nil, protocol.Info{}, paused
	}
	if o.Resources == "" {
		if saved, e := ReadInfo(o.Root); e == nil {
			o.Resources = saved.Resources
		}
	}
	if o.Resources == "" {
		return nil, protocol.Info{}, errors.New("server resources unavailable; build or install NewsNext first")
	}
	source, err := DaemonDirectory(o.Resources)
	if err != nil {
		return nil, protocol.Info{}, err
	}
	directory := filepath.Join(o.Root, "runtime", "server")
	if err = os.MkdirAll(directory, 0700); err != nil {
		return nil, protocol.Info{}, err
	}
	snapshot, err := os.MkdirTemp(directory, "snapshot-")
	if err != nil {
		return nil, protocol.Info{}, err
	}
	keepSnapshot := false
	defer func() {
		if !keepSnapshot {
			_ = os.RemoveAll(snapshot)
		}
	}()
	binary := "newsnext-server"
	if goruntime.GOOS == "windows" {
		binary += ".exe"
	}
	if err = copyTree(ctx, filepath.Join(source, "app", "daemon"), filepath.Join(snapshot, "app", "daemon")); err != nil {
		return nil, protocol.Info{}, err
	}
	if err = copyTree(ctx, filepath.Join(source, "bin", binary), filepath.Join(snapshot, "bin", binary)); err != nil {
		return nil, protocol.Info{}, err
	}
	body, err := os.ReadFile(filepath.Join(source, "build.json"))
	if err != nil {
		return nil, protocol.Info{}, err
	}
	var manifest struct {
		Production   bool   `json:"production"`
		WebDirectory string `json:"webDirectory"`
	}
	if err = json.Unmarshal(body, &manifest); err != nil {
		return nil, protocol.Info{}, err
	}
	body, err = json.Marshal(manifest)
	if err != nil {
		return nil, protocol.Info{}, err
	}
	if err = os.WriteFile(filepath.Join(snapshot, "build.json"), body, 0600); err != nil {
		return nil, protocol.Info{}, err
	}
	web, err := WebDirectory(snapshot, manifest.WebDirectory)
	if err != nil {
		return nil, protocol.Info{}, err
	}
	args := []string{"--config-dir", o.Root, "--resources", filepath.Join(snapshot, "app", "daemon"), "--web-directory", web, "--runtime-directory", snapshot}
	if o.Endpoint != "" {
		args = append(args, "--endpoint", o.Endpoint)
	}
	if manifest.Production {
		args = append(args, "--production")
	}
	if o.Database != "" {
		args = append(args, "--db", o.Database)
	}
	if o.Readonly {
		args = append(args, "--readonly")
	} else {
		args = append(args, "--create")
	}
	log, err := os.OpenFile(filepath.Join(directory, "server.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
	if err != nil {
		return nil, protocol.Info{}, err
	}
	defer log.Close()
	if existing != nil {
		if err = existing.Call(ctx, protocol.ServerShutdownMethod, map[string]any{}, nil); err != nil {
			return nil, info, err
		}
		select {
		case <-existing.Done:
		case <-ctx.Done():
			return nil, info, ctx.Err()
		}
	}
	launch := func() (*exec.Cmd, error) {
		cmd := exec.Command(filepath.Join(snapshot, "bin", binary), args...)
		cmd.Dir = snapshot
		cmd.Stdout = log
		cmd.Stderr = log
		detach(cmd)
		return cmd, cmd.Start()
	}
	cmd, err := launch()
	if err != nil {
		return nil, protocol.Info{}, err
	}
	exited := make(chan error, 1)
	running := true
	wait := func(command *exec.Cmd) { exited <- command.Wait() }
	go wait(cmd)
	// Only the launch candidate belongs to this caller. Once connected, the
	// selected server is independent of this client and its context.
	discard := func() {
		if running {
			_ = cmd.Process.Kill()
			<-exited
			running = false
		}
	}
	ticker := time.NewTicker(100 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			discard()
			return nil, protocol.Info{}, ctx.Err()
		case failure := <-exited:
			running = false
			var exit *exec.ExitError
			if !errors.As(failure, &exit) || exit.ExitCode() != 75 {
				discard()
				return nil, protocol.Info{}, fmt.Errorf("server exited during startup: %v; see %s", failure, log.Name())
			}
		case <-ticker.C:
			if c, ready, e := connectLifecycle(ctx, o.Root, notify); e == nil {
				e = checkProtocol(ready)
				if e == nil {
					e = validate(ready)
				}
				if e != nil {
					c.Close()
					discard()
					return nil, ready, e
				}
				keepSnapshot = ready.PID == cmd.Process.Pid
				if !keepSnapshot {
					discard()
				}
				return c, ready, nil
			} else if errors.Is(e, ErrProtocol) {
				discard()
				return nil, ready, e
			}
			if !running {
				cmd, err = launch()
				if err != nil {
					discard()
					return nil, protocol.Info{}, err
				}
				running = true
				go wait(cmd)
			}
		}
	}
}

func copyTree(ctx context.Context, source, destination string) error {
	return filepath.WalkDir(source, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		relative, err := filepath.Rel(source, path)
		if err != nil {
			return err
		}
		target := filepath.Join(destination, relative)
		info, err := entry.Info()
		if err != nil {
			return err
		}
		if entry.IsDir() {
			return os.MkdirAll(target, info.Mode().Perm())
		}
		if err = os.MkdirAll(filepath.Dir(target), 0700); err != nil {
			return err
		}
		input, err := os.Open(path)
		if err != nil {
			return err
		}
		defer input.Close()
		output, err := os.OpenFile(target, os.O_CREATE|os.O_EXCL|os.O_WRONLY, info.Mode().Perm())
		if err != nil {
			return err
		}
		_, err = io.Copy(output, input)
		return errors.Join(err, output.Close())
	})
}
