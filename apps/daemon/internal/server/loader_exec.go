package server

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"sync/atomic"
	"time"

	"github.com/MoeForge/moego/json"
)

var loaderCommandName = regexp.MustCompile(`^[a-zA-Z0-9_][a-zA-Z0-9_.+-]{0,127}$`)
var loaderCommandSlots = make(chan struct{}, 4)

type loaderCommands struct {
	rules []any
	calls atomic.Int32
}

func (c *loaderCommands) allows(command string, args []string) bool {
	for _, entry := range c.rules {
		rule := object(entry)
		if rule["command"] != command {
			continue
		}
		value, present := rule["args"]
		if !present {
			return true
		}
		expected, ok := value.([]any)
		if ok && slices.EqualFunc(expected, args, func(a any, b string) bool { return a == b }) {
			return true
		}
	}
	return false
}

// Desktop launches on macOS often omit Homebrew from PATH.
func loaderCommandPath(command string) (string, error) {
	path, err := exec.LookPath(command)
	if runtime.GOOS == "darwin" && errors.Is(err, exec.ErrNotFound) {
		for _, dir := range []string{"/opt/homebrew/bin", "/usr/local/bin"} {
			if candidate, e := exec.LookPath(filepath.Join(dir, command)); e == nil {
				return candidate, nil
			}
		}
	}
	return path, err
}

type commandOutput struct {
	strings.Builder
	remaining *atomic.Int64
	cancel    context.CancelFunc
}

func (out *commandOutput) Write(p []byte) (int, error) {
	if out.remaining.Add(-int64(len(p))) < 0 {
		out.cancel()
		return 0, errors.New("Command output exceeds 4 MiB")
	}
	return out.Builder.Write(p)
}

func (c *loaderCommands) run(parent context.Context, input json.RawMessage) (Object, error) {
	var request struct {
		Command string `json:"command"`
		Binary  bool   `json:"binary"`
		Args    []any  `json:"args"`
	}
	if len(input) > 1<<20 || json.Unmarshal(input, &request) != nil || !loaderCommandName.MatchString(request.Command) || request.Args == nil || len(request.Args) > 128 {
		return nil, invalid("Invalid command or arguments")
	}
	args := make([]string, len(request.Args))
	for i, value := range request.Args {
		arg, ok := value.(string)
		if !ok || len(arg) > 16384 || strings.ContainsRune(arg, 0) {
			return nil, invalid("Invalid command argument")
		}
		args[i] = arg
	}
	if !c.allows(request.Command, args) {
		return nil, fail("FORBIDDEN", "No matching exec rule for this command and arguments")
	}
	if c.calls.Add(1) > 8 {
		return nil, fail("EXEC_LIMIT", "Too many commands in one load")
	}
	ctx, cancel := context.WithTimeout(parent, 30*time.Second)
	defer cancel()
	select {
	case loaderCommandSlots <- struct{}{}:
		defer func() { <-loaderCommandSlots }()
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	path, err := loaderCommandPath(request.Command)
	if err != nil || !filepath.IsAbs(path) {
		return nil, fail("EXEC_NOT_FOUND", "Command unavailable: "+request.Command)
	}
	dir, err := os.MkdirTemp("", "newsnext-command-*")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)
	cmd := exec.CommandContext(ctx, path, args...)
	cmd.Dir = dir
	cmd.WaitDelay = time.Second
	configureLoaderCommand(cmd)
	cmd.Env = []string{"GH_PROMPT_DISABLED=1", "GH_NO_UPDATE_NOTIFIER=1", "GH_PAGER=cat"}
	for _, key := range []string{"HOME", "USER", "PATH", "LANG", "LC_ALL", "TMPDIR", "XDG_CONFIG_HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "SystemRoot", "TEMP", "TMP"} {
		if value, ok := os.LookupEnv(key); ok {
			cmd.Env = append(cmd.Env, key+"="+value)
		}
	}
	var remaining atomic.Int64
	remaining.Store(4 << 20)
	stdout, stderr := &commandOutput{remaining: &remaining, cancel: cancel}, &commandOutput{remaining: &remaining, cancel: cancel}
	cmd.Stdout, cmd.Stderr = stdout, stderr
	err = cmd.Run()
	if remaining.Load() < 0 {
		return nil, fail("EXEC_LIMIT", "Command output exceeds 4 MiB")
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	var exit *exec.ExitError
	if err != nil && !errors.As(err, &exit) {
		return nil, fail("EXEC_FAILED", "Could not run "+request.Command)
	}
	if request.Binary {
		// JSON encodes byte slices as base64. Preserve non-UTF-8 input for HTML and RSS decoders.
		return Object{"stdout": []byte(stdout.String()), "exitCode": cmd.ProcessState.ExitCode()}, nil
	}
	return Object{"stdout": stdout.String(), "stderr": stderr.String(), "exitCode": cmd.ProcessState.ExitCode()}, nil
}
