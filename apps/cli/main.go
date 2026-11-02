package main

import (
	"context"
	"encoding/json"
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

	"newsnext/cli/internal/contracts"
)

func main() {
	if filepath.Base(os.Args[0]) == nativeHostExecutable() {
		config, err := nativeApplication("")
		if err != nil {
			_ = nativeWrite(os.Stdout, map[string]any{"type": "error", "requestId": nil, "code": "SDK_REQUEST_FAILED", "message": err.Error()})
			return
		}
		ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
		defer cancel()
		_ = nativeHost(ctx, config, os.Stdin, os.Stdout)
		return
	}
	argv := os.Args[1:]
	args, err := parseArguments(argv)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	if args.Version {
		fmt.Fprintln(os.Stdout, contracts.Data.Version)
		return
	}
	if args.Help {
		fmt.Fprint(os.Stdout, usage)
		return
	}
	config, err := application(args, "")
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	code, err := run(ctx, args, config, os.Stdin, os.Stdout, os.Stderr)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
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
	data, err := encode(value)
	if err != nil {
		return err
	}
	if pretty {
		var formatted any
		if err := json.Unmarshal(data, &formatted); err != nil {
			return err
		}
		data, err = json.MarshalIndent(formatted, "", "  ")
		if err != nil {
			return err
		}
	}
	return writeAll(output, append(data, '\n'))
}
func emit(output io.Writer, value any) error {
	data, err := encode(value)
	if err != nil {
		return err
	}
	if len(data) > maxFrame {
		return errors.New("SDK frame exceeds 64 MiB")
	}
	return writeAll(output, append(data, '\n'))
}

func run(parent context.Context, a arguments, c configuration, input io.Reader, output, diagnostics io.Writer) (int, error) {
	if a.Command == "native-host" {
		return 0, nativeHost(parent, c, input, output)
	}
	if a.Command == "log" {
		return 0, followLogs(parent, c, a.Timeout, output)
	}
	if a.Command == "__sdk" {
		return 0, sdkRequest(parent, a, c, input, output)
	}
	ctx, cancel := context.WithTimeout(parent, a.Timeout)
	defer cancel()
	print := func(value any) error { return printJSON(output, value, a.Flags["pretty"]) }
	switch a.Command {
	case "start":
		startup, stop := context.WithTimeout(ctx, 20*time.Second)
		defer stop()
		if err := ensureDesktop(startup, c, "open"); err != nil {
			return 0, err
		}
		value, err := waitDaemon(startup, c)
		if err != nil {
			return 0, err
		}
		return 0, print(value)
	case "restart":
		ok, err := desktopRequest(ctx, c, "restart")
		if err != nil {
			return 0, err
		}
		if !ok {
			return 0, errors.New("The desktop App is not running. Open NewsNext or use newsnext start.")
		}
		value, err := rpc(ctx, c.Endpoint, "status", map[string]any{}, nil)
		if err != nil {
			return 0, err
		}
		return 0, print(value)
	case "stop":
		if running, err := desktopRequest(ctx, c, "stop"); err != nil {
			return 0, err
		} else if running {
			for {
				peer, err := dial(ctx, c.Endpoint+".desktop")
				if unavailable(err) {
					return 0, print(map[string]any{"stopped": true})
				}
				if err != nil {
					return 0, err
				}
				peer.Close()
				select {
				case <-ctx.Done():
					return 0, ctx.Err()
				case <-time.After(50 * time.Millisecond):
				}
			}
		}
		_, err := rpc(ctx, c.Endpoint, "stop", map[string]any{}, nil)
		if err != nil && !unavailable(err) {
			return 0, err
		}
		if err == nil {
			for i := 0; i < 200; i++ {
				connection, err := dial(ctx, c.Endpoint)
				if err != nil {
					break
				}
				connection.Close()
				select {
				case <-ctx.Done():
					return 0, ctx.Err()
				case <-time.After(25 * time.Millisecond):
				}
				if i == 199 {
					return 0, errors.New("Daemon did not stop")
				}
			}
		}
		return 0, print(nil)
	case "status":
		value, err := rpc(ctx, c.Endpoint, "status", map[string]any{}, nil)
		if err != nil {
			return 0, err
		}
		if a.Flags["pretty"] {
			return 0, print(value)
		}
		var status struct {
			PID               int            `json:"pid"`
			WebURL            string         `json:"webUrl"`
			LocalSources      map[string]any `json:"localSources"`
			SelectedBrowserID *string        `json:"selectedBrowserId"`
			Browsers          []struct {
				ID               string `json:"id"`
				Browser          string `json:"browser"`
				ExtensionVersion string `json:"extensionVersion"`
				Connected        bool   `json:"connected"`
			} `json:"browsers"`
		}
		if err := json.Unmarshal(value, &status); err != nil {
			return 0, err
		}
		count := 0
		for _, browser := range status.Browsers {
			if browser.Connected {
				count++
			}
		}
		fmt.Fprintf(output, "NewsNext is running (PID %d).\nWeb: %s\nInsight files: %s\nSource files: %s (%d local sources)\nBrowsers: %d\n", status.PID, status.WebURL, c.Insights, c.Sources, len(status.LocalSources), count)
		for _, browser := range status.Browsers {
			suffix := ""
			if status.SelectedBrowserID != nil && *status.SelectedBrowserID == browser.ID {
				suffix += " [selected]"
			}
			if !browser.Connected {
				suffix += " [disconnected]"
			}
			id := browser.ID
			if len(id) > 8 {
				id = id[:8]
			}
			fmt.Fprintf(output, "  %s %s (%s)%s\n", browser.Browser, browser.ExtensionVersion, id, suffix)
		}
		return 0, nil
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
		if err := writeAll(output, []byte(result.Stdout)); err != nil {
			return 0, err
		}
		return 0, writeAll(diagnostics, []byte(result.Stderr))
	case "insight.list", "insight.create", "insight.validate":
		method := strings.Replace(a.Command, "insight.", "insights.", 1)
		params := map[string]any{}
		if len(a.Positionals) > 0 {
			params["insightId"] = a.Positionals[0]
		}
		if a.Command == "insight.create" {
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
		if a.Command == "insight.validate" {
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
		status, err := rpc(ctx, c.Endpoint, "status", map[string]any{}, nil)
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
		platform := runtime.GOOS
		if platform == "windows" {
			platform = "win32"
		}
		return 0, print(map[string]any{"runtime": map[string]any{"name": "go", "version": runtime.Version()}, "platform": platform, "database": c.Database, "configDirectory": c.Root, "daemon": daemon, "nativeHosts": hosts})
	}
	return 0, errors.New("Unknown command")
}

func sdkRequest(parent context.Context, a arguments, c configuration, input io.Reader, output io.Writer) error {
	work := func() error {
		startup, cancel := context.WithTimeout(parent, a.Timeout)
		defer cancel()
		if err := ensureApp(startup, c); err != nil {
			return err
		}
		data, err := limitedInput(input, 8*1024*1024)
		if err != nil {
			return err
		}
		var request map[string]any
		if err := json.Unmarshal(data, &request); err != nil {
			return err
		}
		if request == nil {
			return errors.New("Invalid SDK request")
		}
		timeout := a.Timeout
		if value, ok := request["timeoutMs"]; ok {
			number, ok := value.(float64)
			if !ok || number < 1 || number > 600000 || number != float64(int64(number)) {
				return errors.New("Invalid SDK timeoutMs")
			}
			timeout = time.Duration(number) * time.Millisecond
		} else {
			request["timeoutMs"] = timeout.Milliseconds()
		}
		_, err = rpcIdle(parent, c.Endpoint, "sdk.request", request, timeout, func(method string, data json.RawMessage) error {
			if method != "sdk.data" {
				return errors.New("Unexpected SDK notification")
			}
			return emit(output, map[string]any{"version": 1, "type": "data", "data": data})
		})
		if err != nil {
			return err
		}
		return emit(output, map[string]any{"version": 1, "type": "end"})
	}
	if err := work(); err != nil {
		return emit(output, map[string]any{"version": 1, "type": "error", "error": errorInfo(err)})
	}
	return nil
}
