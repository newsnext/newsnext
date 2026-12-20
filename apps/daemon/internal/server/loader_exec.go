package server

import (
	"bytes"
	"context"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync/atomic"
	"time"

	"github.com/MoeForge/moego/json"
	"github.com/MoeForge/moego/regexp"

	"newsnext/server/internal/script"
)

var loaderCommandName = regexp.MustCompile(`^[a-zA-Z0-9_][a-zA-Z0-9_.+-]{0,127}$`)
var loaderCommandSlots = make(chan struct{}, 4)

type loaderCommands struct {
	rules []any
	paths *commandPathCache
	calls atomic.Int32
}

// Only catalog validation may defer an argument containing a template.
// Execution always matches every rendered argument literally.
func matchesExecRule(rules []any, command string, args []any, allowTemplates bool) bool {
	for _, entry := range rules {
		rule := object(entry)
		if rule["command"] != command {
			continue
		}
		value, present := rule["args"]
		if !present {
			return true
		}
		expected, ok := value.([]any)
		if ok && slices.EqualFunc(expected, args, func(want, arg any) bool {
			return want == arg || allowTemplates && isInputTemplate(text(arg))
		}) {
			return true
		}
	}
	return false
}

// Only search absolute directories. Never use the daemon's working directory
// or let PATHEXT select a shell script or a batch file on Windows.
func loaderCommandPath(command, searchPath string) (string, error) {
	if !loaderCommandName.MatchString(command) {
		return "", exec.ErrNotFound
	}
	if runtime.GOOS == "windows" {
		switch strings.ToLower(filepath.Ext(command)) {
		case ".bat", ".cmd", ".ps1":
			return "", exec.ErrNotFound
		case ".exe":
		default:
			command += ".exe"
		}
	}
	for _, dir := range filepath.SplitList(searchPath) {
		if !filepath.IsAbs(dir) {
			continue
		}
		path := filepath.Join(dir, command)
		if runtime.GOOS == "windows" {
			if info, err := os.Stat(path); err == nil && info.Mode().IsRegular() {
				return path, nil
			}
		} else if _, err := exec.LookPath(path); err == nil {
			return path, nil
		}
	}
	return "", exec.ErrNotFound
}

type commandOutput struct {
	data      bytes.Buffer
	remaining *atomic.Int64
	cancel    context.CancelFunc
}

func (out *commandOutput) Write(p []byte) (int, error) {
	if out.remaining.Add(-int64(len(p))) < 0 {
		out.cancel()
		return 0, errors.New("Command output exceeds 4 MiB")
	}
	return out.data.Write(p)
}

type loaderCommandResult struct {
	stdout, stderr []byte
	exitCode       int
}

func (c *loaderCommands) scriptExec() script.Binding {
	if len(c.rules) == 0 {
		return nil
	}
	return func(ctx context.Context, input json.RawMessage) (Object, error) {
		value, err := c.run(ctx, input)
		return value, scriptHostError(err)
	}
}

func (c *loaderCommands) run(parent context.Context, input json.RawMessage) (Object, error) {
	var request struct {
		Command string `json:"command"`
		Args    []any  `json:"args"`
	}
	if len(input) > 1<<20 || json.Unmarshal(input, &request) != nil {
		return nil, invalid("Invalid command or arguments")
	}
	output, err := c.execute(parent, request.Command, request.Args)
	if err != nil {
		return nil, err
	}
	return Object{"stdout": string(output.stdout), "stderr": string(output.stderr), "exitCode": output.exitCode}, nil
}

// Both authored ctx.exec and declarative loaders authorize the final argv here.
func (c *loaderCommands) execute(parent context.Context, command string, arguments []any) (*loaderCommandResult, error) {
	if !loaderCommandName.MatchString(command) || arguments == nil || len(arguments) > 128 {
		return nil, invalid("Invalid command or arguments")
	}
	args := make([]string, len(arguments))
	size := len(command)
	for i, value := range arguments {
		arg, ok := value.(string)
		size += len(arg)
		if !ok || len(arg) > 16384 || size > 1<<20 || strings.ContainsRune(arg, 0) {
			return nil, invalid("Invalid command argument")
		}
		args[i] = arg
	}
	if !matchesExecRule(c.rules, command, arguments, false) {
		return nil, fail("FORBIDDEN", "No matching exec rule for this command and arguments")
	}
	if c.calls.Add(1) > 8 {
		return nil, fail("EXEC_LIMIT", "Too many commands in one execution")
	}
	ctx, cancel := context.WithTimeout(parent, 30*time.Second)
	defer cancel()
	select {
	case loaderCommandSlots <- struct{}{}:
		defer func() { <-loaderCommandSlots }()
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	searchPath, err := c.paths.get(ctx)
	if err != nil {
		return nil, err
	}
	path, err := loaderCommandPath(command, searchPath)
	if err != nil {
		return nil, fail("EXEC_NOT_FOUND", "Command unavailable: "+command)
	}
	dir, err := os.MkdirTemp("", "newsnext-command-*")
	if err != nil {
		return nil, fail("EXEC_FAILED", "Could not create command working directory")
	}
	defer os.RemoveAll(dir)
	cmd := loaderCommand{path: path, dir: dir, args: args, env: commandEnvironment(searchPath)}
	cmd.env = append(cmd.env, "GH_PROMPT_DISABLED=1", "GH_NO_UPDATE_NOTIFIER=1", "GH_PAGER=cat")
	return cmd.output(ctx, cancel)
}

func commandEnvironment(searchPath string) []string {
	env := []string{"PATH=" + searchPath}
	for _, key := range []string{"HOME", "USER", "LANG", "LC_ALL", "TMPDIR", "XDG_CONFIG_HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "SystemRoot", "TEMP", "TMP"} {
		if value, ok := os.LookupEnv(key); ok {
			env = append(env, key+"="+value)
		}
	}
	return env
}

func (cmd loaderCommand) output(ctx context.Context, cancel context.CancelFunc) (*loaderCommandResult, error) {
	var remaining atomic.Int64
	remaining.Store(4 << 20)
	stdout, stderr := &commandOutput{remaining: &remaining, cancel: cancel}, &commandOutput{remaining: &remaining, cancel: cancel}
	exitCode, err := cmd.capture(ctx, stdout, stderr)
	if remaining.Load() < 0 {
		return nil, fail("EXEC_LIMIT", "Command output exceeds 4 MiB")
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if err != nil {
		return nil, fail("EXEC_FAILED", "Could not run "+filepath.Base(cmd.path))
	}
	return &loaderCommandResult{stdout: stdout.data.Bytes(), stderr: stderr.data.Bytes(), exitCode: exitCode}, nil
}

type loaderCommand struct {
	path, dir string
	args, env []string
}

// Own the pipes so we can reap the process group before waiting for EOF.
// A descendant may still hold a copy of either output handle.
func (cmd loaderCommand) capture(ctx context.Context, stdout, stderr io.Writer) (int, error) {
	out, outWriter, err := os.Pipe()
	if err != nil {
		return 0, err
	}
	defer out.Close()
	errOut, errWriter, err := os.Pipe()
	if err != nil {
		outWriter.Close()
		return 0, err
	}
	defer errOut.Close()
	done := make(chan error, 2)
	drain := func(dst io.Writer, src *os.File) {
		_, err := io.Copy(dst, src)
		done <- err
	}
	go drain(stdout, out)
	go drain(stderr, errOut)
	code, err := cmd.run(ctx, outWriter, errWriter)
	outWriter.Close()
	errWriter.Close()
	timer := time.AfterFunc(time.Second, func() {
		out.Close()
		errOut.Close()
	})
	defer timer.Stop()
	return code, errors.Join(err, <-done, <-done)
}
