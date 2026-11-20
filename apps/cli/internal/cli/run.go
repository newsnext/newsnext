package cli

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"

	"github.com/MoeForge/moego/json"
	"newsnext/cli/internal/contracts"
	"newsnext/cli/internal/ipc"
	"newsnext/cli/internal/nativehost"
	daemonruntime "newsnext/server/runtime"
)

func Run() {
	// go -C changes the child process directory; restore the development caller's
	// directory so file arguments behave like the installed CLI.
	if directory := os.Getenv("NEWSNEXT_CLI_CWD"); directory != "" {
		os.Unsetenv("NEWSNEXT_CLI_CWD")
		if err := os.Chdir(directory); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
	}
	if filepath.Base(os.Args[0]) == nativeHostExecutable() {
		config, err := nativeApplication("")
		if err != nil {
			_ = nativehost.Write(os.Stdout, map[string]any{"type": "error", "code": "SDK_REQUEST_FAILED", "message": err.Error()})
			return
		}
		ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
		defer cancel()
		_ = nativehost.Run(ctx, config.Endpoint, os.Stdin, os.Stdout)
		return
	}
	args, err := parseArguments(os.Args[1:])
	if err != nil {
		argumentError(os.Stderr, args, err)
		os.Exit(1)
	}
	if args.Version {
		if _, err := fmt.Fprintln(os.Stdout, contracts.Data.Version); err != nil {
			_ = printCommandError(os.Stderr, args, err)
			os.Exit(1)
		}
		return
	}
	if args.Help != "" {
		fmt.Fprint(os.Stdout, args.Help)
		return
	}
	if args.Command == "install-skill" {
		if err := runInstallSkillCommand(args, os.Stdout); err != nil {
			_ = printCommandError(os.Stderr, args, err)
			os.Exit(1)
		}
		return
	}
	config, err := application(args, "")
	if err != nil {
		_ = printCommandError(os.Stderr, args, err)
		os.Exit(1)
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	code, err := run(ctx, args, config, os.Stdin, os.Stdout, os.Stderr)
	if err != nil {
		_ = printCommandError(os.Stderr, args, commandError(err, args, config))
		code = 1
	}
	if code != 0 {
		os.Exit(code)
	}
}

func limitedInput(input io.Reader, limit int) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(input, int64(limit+1)))
	if len(data) > limit {
		return nil, errors.New("Input exceeds size limit")
	}
	return data, err
}
func printJSON(output io.Writer, value any, pretty bool) error {
	data, err := ipc.Encode(value)
	if err != nil {
		return err
	}
	if pretty {
		var formatted bytes.Buffer
		if err := json.Indent(&formatted, data, "", "  "); err != nil {
			return err
		}
		data = formatted.Bytes()
	}
	return ipc.WriteAll(output, append(data, '\n'))
}
func run(parent context.Context, a arguments, c configuration, input io.Reader, output, diagnostics io.Writer) (int, error) {
	if a.Command == "native-host" {
		return 0, nativehost.Run(parent, c.Endpoint, input, output)
	}
	if a.Command == "log" {
		return 0, runLogs(parent, a, c, output)
	}
	ctx, cancel := context.WithTimeout(parent, a.Timeout)
	defer cancel()
	print := func(value any) error {
		return printResult(output, a, c, value)
	}
	switch a.Command {
	case "start":
		startup, stop := context.WithTimeout(ctx, 20*time.Second)
		defer stop()
		client, _, err := daemonruntime.Ensure(startup, daemonruntime.LaunchOptions{Root: c.Root, Database: c.Database, Endpoint: c.Endpoint, Resources: c.Resources, Start: true, Resume: true}, nil)
		if err != nil {
			return 0, err
		}
		client.Close()
		if err := ensureDesktop(startup, c); err != nil {
			return 0, err
		}
		value, err := ipc.Wait(startup, c.Endpoint)
		if err != nil {
			return 0, err
		}
		return 0, print(value)
	case "restart":
		client, _, err := daemonruntime.Ensure(ctx, daemonruntime.LaunchOptions{Root: c.Root, Database: c.Database, Endpoint: c.Endpoint, Resources: c.Resources, Start: true, Restart: true, Resume: true}, nil)
		if err != nil {
			return 0, err
		}
		client.Close()
		value, err := ipc.Call(ctx, c.Endpoint, "status", map[string]any{})
		if err != nil {
			return 0, err
		}
		return 0, print(value)
	case "stop":
		if err := daemonruntime.Pause(c.Root); err != nil {
			return 0, err
		}
		_, err := ipc.Call(ctx, c.Endpoint, "stop", map[string]any{})
		if err != nil && !ipc.Unavailable(err) {
			return 0, err
		}
		for {
			connection, err := ipc.Dial(ctx, c.Endpoint)
			if err != nil {
				break
			}
			connection.Close()
			select {
			case <-ctx.Done():
				return 0, ctx.Err()
			case <-time.After(25 * time.Millisecond):
			}
		}
		return 0, print(nil)
	case "status":
		value, err := ipc.Call(ctx, c.Endpoint, "status", map[string]any{})
		if err != nil {
			return 0, err
		}
		return 0, print(value)
	case "eval":
		var script string
		if len(a.Positionals) > 0 {
			script = a.Positionals[0]
		} else {
			if file, ok := input.(*os.File); ok {
				if stat, err := file.Stat(); err == nil && stat.Mode()&os.ModeCharDevice != 0 {
					return 0, errors.New("Provide JavaScript as an argument or pipe a script to stdin")
				}
			}
			data, err := limitedInput(input, 1024*1024)
			if err != nil {
				return 0, err
			}
			script = string(data)
		}
		value, err := call(ctx, c, "javascript.eval", map[string]any{"script": script, "timeoutMs": a.Timeout.Milliseconds(), "pretty": a.Flags["pretty"]})
		if err != nil {
			return 0, err
		}
		var result struct {
			Stdout string `json:"stdout"`
			Stderr string `json:"stderr"`
		}
		if err := json.Unmarshal(value, &result); err != nil {
			return 0, err
		}
		if err := ipc.WriteAll(output, []byte(result.Stdout)); err != nil {
			return 0, err
		}
		return 0, ipc.WriteAll(diagnostics, []byte(result.Stderr))
	case "widget.list", "widget.create", "widget.validate":
		method := strings.Replace(a.Command, "widget.", "widgets.", 1)
		params := map[string]any{}
		if len(a.Positionals) > 0 {
			params["widgetId"] = a.Positionals[0]
		}
		if a.Command == "widget.create" {
			preset := a.Values["preset"]
			if preset == "" {
				preset = "live-card"
			}
			params["preset"] = preset
			params["force"] = a.Flags["force"]
		}
		value, err := call(ctx, c, method, params)
		if err != nil {
			return 0, err
		}
		if err := print(value); err != nil {
			return 0, err
		}
		if a.Command == "widget.validate" {
			var results []struct {
				Valid bool `json:"valid"`
			}
			if err := json.Unmarshal(value, &results); err != nil {
				return 0, err
			}
			for _, result := range results {
				if !result.Valid {
					return 1, nil
				}
			}
		}
		return 0, nil
	case "install-native-host":
		value, err := installNative(c, a)
		if err != nil {
			return 0, err
		}
		return 0, print(value)
	case "doctor":
		status, err := ipc.Call(ctx, c.Endpoint, "status", map[string]any{})
		var daemon any = status
		if err != nil {
			daemon = map[string]any{"connected": false, "error": err.Error()}
		}
		hosts := []any{}
		for _, browser := range browsers {
			value, err := registration(browser, c.Production)
			if err != nil {
				value = map[string]any{"browser": browser, "supported": false, "error": err.Error()}
			}
			hosts = append(hosts, value)
		}
		return 0, print(map[string]any{"runtime": map[string]any{"name": "go", "version": runtime.Version()}, "platform": runtime.GOOS, "database": c.Database, "configDirectory": c.Root, "daemon": daemon, "nativeHosts": hosts})
	}
	return 0, errors.New("Unknown command")
}
