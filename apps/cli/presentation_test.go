package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"strings"
	"testing"

	"github.com/spf13/cobra"
)

func TestHelpRouting(t *testing.T) {
	var topics []*cobra.Command
	var visit func(*cobra.Command)
	visit = func(parent *cobra.Command) {
		for _, command := range parent.Commands() {
			if command.Hidden || command.Name() == "help" {
				continue
			}
			topics = append(topics, command)
			visit(command)
		}
	}
	visit(cliCommand())
	for _, topic := range topics {
		words := strings.Fields(strings.ReplaceAll(commandID(topic), ".", " "))
		for _, argv := range [][]string{append([]string{"help"}, words...), append(append([]string{}, words...), "--help")} {
			args, err := parseArguments(argv)
			if err != nil || args.Help == "" || args.Command != commandID(topic) {
				t.Fatalf("help route %v: %+v, %v", argv, args, err)
			}
			help := args.Help
			if !strings.HasPrefix(help, "newsnext "+strings.Join(words, " ")+" - ") || !strings.Contains(help, "\nExamples:\n") {
				t.Fatalf("missing command-specific help for %v: %s", argv, help)
			}
		}
	}
	general := renderHelp(cliCommand())
	for _, argv := range [][]string{nil, {"help"}, {"--help"}} {
		args, err := parseArguments(argv)
		if err != nil || args.Help != general {
			t.Fatalf("general help %v: %+v, %v", argv, args, err)
		}
	}
	for _, argv := range [][]string{{"skill"}, {"skill", "references/sdk.md"}, {"help", "skill"}, {"help", "status", "extra"}, {"__sdk", "--json"}, {"__sdk", "extra"}, {"native-host", "--json"}, {"eval", "--json"}, {"status", "--timeout", "0.0001"}} {
		if _, err := parseArguments(argv); err == nil {
			t.Fatalf("accepted unsupported invocation: %v", argv)
		}
	}
	args, err := parseArguments([]string{"--json", "insight", "list"})
	if err != nil || !args.Flags["json"] {
		t.Fatalf("JSON connection prefix rejected: %+v, %v", args, err)
	}
}

func TestPrettyJSONPreservesNumbers(t *testing.T) {
	var output bytes.Buffer
	value := json.RawMessage(`{"integer":9007199254740993,"text":"<news>&"}`)
	if err := printJSON(&output, value, true); err != nil {
		t.Fatal(err)
	}
	var compact bytes.Buffer
	if err := json.Compact(&compact, output.Bytes()); err != nil || compact.String() != string(value) {
		t.Fatalf("formatting changed JSON values: %s, %v", &output, err)
	}
}

func TestJSONOutputSelection(t *testing.T) {
	for _, example := range []struct {
		command  string
		terminal bool
		flags    map[string]bool
		json     bool
	}{
		{command: "doctor", terminal: true},
		{command: "doctor", json: true},
		{command: "insight.list", terminal: true},
		{command: "insight.list", json: true},
		{command: "status", terminal: true},
		{command: "status"},
		{command: "status", terminal: true, flags: map[string]bool{"json": true}, json: true},
		{command: "status", flags: map[string]bool{"pretty": true}, json: true},
		{command: "doctor", terminal: true, flags: map[string]bool{"pretty": true}, json: true},
		{command: "doctor", terminal: true, flags: map[string]bool{"pretty": false}},
		{command: "doctor", flags: map[string]bool{"json": false}},
		{command: "log", flags: map[string]bool{"json": false}},
		{command: "doctor", flags: map[string]bool{"json": false, "pretty": true}, json: true},
	} {
		args, err := parseArguments(strings.Fields(strings.ReplaceAll(example.command, ".", " ")))
		if err != nil {
			t.Fatal(err)
		}
		args.Flags = example.flags
		if got := jsonOutput(args, example.terminal); got != example.json {
			t.Errorf("output selection %+v: JSON = %v", example, got)
		}
	}
}

func TestSummaryPreservesInvalidInsightDetails(t *testing.T) {
	value := json.RawMessage(`[{"id":"broken","valid":false,"error":"Missing query: latest"},{"id":"working","valid":true,"title":"Daily news"}]`)
	var output bytes.Buffer
	if err := printSummary(&output, "insight.validate", value, configuration{}); err != nil {
		t.Fatal(err)
	}
	for _, text := range []string{"broken", "Invalid", "Missing query: latest", "working", "Valid", "2 Insights, 1 invalid"} {
		if !strings.Contains(output.String(), text) {
			t.Errorf("missing %q in summary: %s", text, &output)
		}
	}
	output.Reset()
	if err := printJSON(&output, value, false); err != nil {
		t.Fatal(err)
	}
	if strings.TrimSpace(output.String()) != string(value) {
		t.Fatalf("machine output changed: %s", &output)
	}
}

func TestStatusSummaryDistinguishesBrowserStates(t *testing.T) {
	value := json.RawMessage(`{"pid":42,"daemonVersion":"1.0.0","sourceCount":3,"paths":{"config":"/server-config","sources":"/server-sources","insights":"/server-insights"},"browsers":[{"id":"selected","browser":"chrome","extensionVersion":"1.0","connected":true},{"id":"offline","browser":"firefox","connected":false}],"selectedBrowserId":"selected"}`)
	var output bytes.Buffer
	if err := printSummary(&output, "status", value, configuration{Production: true, Root: "/cli-config"}); err != nil {
		t.Fatal(err)
	}
	for _, text := range []string{"production", "1 connected", "connected, selected", "disconnected", "Disabled", "/server-config", "/server-sources", "/server-insights", "3 local"} {
		if !strings.Contains(output.String(), text) {
			t.Errorf("missing %q in status: %s", text, &output)
		}
	}
	if strings.Contains(output.String(), "/cli-config") {
		t.Fatal("status must use the running Server's paths")
	}
}

func TestArgumentErrorHasRelevantHelpAndSuggestion(t *testing.T) {
	for _, example := range []struct {
		argv []string
		want string
	}{
		{argv: []string{"stats"}, want: "\n  status"},
		{argv: []string{"help", "insight", "creat"}, want: "Did you mean this?\n  create"},
		{argv: []string{"insight", "create"}, want: "newsnext insight create --help"},
		{argv: []string{"status", "--force"}, want: "newsnext status --help"},
		{argv: []string{"status", "--typo"}, want: "newsnext status --help"},
		{argv: []string{"help", "insight", "create", "--unknown"}, want: "newsnext insight create --help"},
	} {
		args, err := parseArguments(example.argv)
		if err == nil {
			t.Fatalf("accepted invalid arguments: %v", example.argv)
		}
		var output bytes.Buffer
		argumentError(&output, args, err)
		if !strings.Contains(output.String(), example.want) {
			t.Errorf("missing %q in diagnostic: %s", example.want, &output)
		}
	}
	if _, err := parseArguments([]string{"unrelated-command"}); err == nil || strings.Contains(err.Error(), "Did you mean") {
		t.Fatalf("unrelated command received a suggestion: %v", err)
	}
	if message := commandError(context.DeadlineExceeded, arguments{Command: "start"}, configuration{Production: true}).Error(); !strings.Contains(message, "startup deadline") || !strings.Contains(message, "--production doctor") {
		t.Fatalf("startup timeout gave the wrong recovery: %s", message)
	}
	remote := &rpcError{Message: "JavaScript execution timed out", Data: map[string]any{"code": "TIMEOUT"}}
	if err := commandError(remote, arguments{Command: "eval"}, configuration{}); !errors.Is(err, remote) || !strings.Contains(err.Error(), "--timeout") {
		t.Fatalf("remote timeout lost its cause or recovery: %v", err)
	}
}

type failedOutput struct{}

func (failedOutput) Write([]byte) (int, error) { return 0, io.ErrClosedPipe }

func TestSummaryPropagatesWriteFailure(t *testing.T) {
	if err := printSummary(failedOutput{}, "stop", nil, configuration{}); !errors.Is(err, io.ErrClosedPipe) {
		t.Fatalf("lost output error: %v", err)
	}
}

func TestCommandResultPresentation(t *testing.T) {
	status := json.RawMessage(`{"pid":42,"daemonVersion":"1.0.0","sourceCount":0,"paths":{"config":"/config","sources":"/sources","insights":"/insights"},"browsers":[]}`)
	values := map[string]any{
		"start": status, "restart": status, "status": status,
		"stop":                nil,
		"doctor":              json.RawMessage(`{"runtime":{"name":"go","version":"go1.27"},"platform":"darwin","database":"/db","configDirectory":"/config","daemon":{"connected":false,"error":"offline"},"nativeHosts":[]}`),
		"install-native-host": map[string]any{"launcher": "/app/native-host", "manifests": []string{"/browser/manifest.json"}},
		"insight.list":        json.RawMessage(`[]`),
		"insight.validate":    json.RawMessage(`[{"id":"broken","valid":false,"error":"Missing title"}]`),
		"insight.create":      map[string]any{"id": "demo", "directory": "/insights/demo", "files": []string{"insight.json"}},
	}
	var visit func(*cobra.Command)
	visit = func(parent *cobra.Command) {
		for _, command := range parent.Commands() {
			if command.Hidden || command.Name() == "help" {
				continue
			}
			if command.HasAvailableSubCommands() {
				visit(command)
				continue
			}
			id := commandID(command)
			if id == "eval" || id == "log" || id == "install-skill" { // These commands have dedicated output tests.
				continue
			}
			value, ok := values[id]
			if !ok {
				t.Fatalf("missing output coverage for %s", id)
			}
			var text bytes.Buffer
			if err := printSummary(&text, id, value, configuration{}); err != nil || text.Len() == 0 {
				t.Fatalf("%s text: %q, %v", id, &text, err)
			}
			if command.Flags().Lookup("json") == nil {
				argv := strings.Fields(strings.ReplaceAll(id, ".", " "))
				if id == "insight.create" {
					argv = append(argv, "demo")
				}
				args, err := parseArguments(argv)
				if err != nil {
					t.Fatal(err)
				}
				var output bytes.Buffer
				if err := printResult(&output, args, configuration{}, value); err != nil || output.String() != text.String() {
					t.Fatalf("%s must retain text when piped: %s, %v", id, &output, err)
				}
				continue
			}
			for _, pretty := range []bool{false, true} {
				argv := append(strings.Fields(strings.ReplaceAll(id, ".", " ")), "--json")
				if id == "insight.create" {
					argv = append(argv, "demo")
				}
				if pretty {
					argv = append(argv, "--pretty")
				}
				args, err := parseArguments(argv)
				if err != nil {
					t.Fatal(err)
				}
				var output bytes.Buffer
				if err := printResult(&output, args, configuration{}, value); err != nil || !json.Valid(output.Bytes()) {
					t.Fatalf("%s JSON: %s, %v", id, &output, err)
				}
				if output.Len() > 16384 || text.Len() > 16384 {
					t.Fatalf("oversized %s summary", id)
				}
			}
		}
	}
	visit(cliCommand())
}

func TestLogFormattingAndWriteFailures(t *testing.T) {
	entries := []logEntry{{ID: 9007199254740993, Timestamp: "now", Level: "warn", Target: "test", Message: "message\nwith newline"}}
	for _, jsonMode := range []bool{false, true} {
		for _, follow := range []bool{false, true} {
			var output bytes.Buffer
			if err := printLogs(&output, entries, jsonMode, follow); err != nil {
				t.Fatal(err)
			}
			if jsonMode {
				if !json.Valid(output.Bytes()) || !strings.Contains(output.String(), "9007199254740993") {
					t.Fatalf("invalid logs: %s", &output)
				}
				if follow && strings.Count(output.String(), "\n") != 1 {
					t.Fatal("JSON Lines entry was split")
				}
			} else if !strings.Contains(output.String(), "WARN message\nwith newline") {
				t.Fatalf("missing text: %s", &output)
			}
			if err := printLogs(failedOutput{}, entries, jsonMode, follow); !errors.Is(err, io.ErrClosedPipe) {
				t.Fatalf("lost output error: %v", err)
			}
		}
	}
	var empty bytes.Buffer
	if err := printLogs(&empty, nil, true, false); err != nil || empty.String() != "[]\n" {
		t.Fatalf("empty logs: %s, %v", &empty, err)
	}
}

func TestConnectionOptionsOnlyExistInDevelopment(t *testing.T) {
	for _, development := range []bool{false, true} {
		for _, topic := range [][]string{nil, {"status"}, {"insight", "list"}, {"eval"}} {
			args, err := parseCommandArguments(commandTree(development), append(append([]string{}, topic...), "--help"))
			if err != nil {
				t.Fatal(err)
			}
			for _, option := range []string{"config-dir", "db", "ipc-name", "production"} {
				if strings.Contains(args.Help, "--"+option) != development {
					t.Fatalf("development=%v help %v exposed wrong options: %s", development, topic, args.Help)
				}
			}
		}
		for _, option := range [][]string{{"--config-dir", "/test"}, {"--db", "/test/db"}, {"--ipc-name", "test"}, {"--production"}, {"--production=false"}} {
			for _, argv := range [][]string{append([]string{"status"}, option...), append(append([]string{}, option...), "status")} {
				_, err := parseCommandArguments(commandTree(development), argv)
				if (err == nil) != development {
					t.Fatalf("development=%v accepted wrong connection options %v: %v", development, argv, err)
				}
			}
		}
	}
}

func TestOutputOptionsMatchCommandPurpose(t *testing.T) {
	for _, command := range [][]string{{"start"}, {"restart"}, {"stop"}, {"install-skill"}, {"install-native-host", "chrome"}, {"insight", "create", "demo"}, {"--version"}} {
		for _, option := range []string{"--json", "--pretty"} {
			argv := append(append([]string{}, command...), option)
			if _, err := parseArguments(argv); err == nil {
				t.Fatalf("unnecessary output option accepted: %v", argv)
			}
			// Parent-local output options must not bypass command-specific support.
			argv = append([]string{option}, command...)
			if _, err := parseArguments(argv); err == nil {
				t.Fatalf("unnecessary prefix output option accepted: %v", argv)
			}
		}
	}
	for _, argv := range [][]string{{"status", "--json"}, {"doctor", "--pretty"}, {"insight", "list", "--json"}, {"insight", "validate", "--pretty"}, {"log", "--json"}, {"eval", "return 1", "--pretty"}} {
		if _, err := parseArguments(argv); err != nil {
			t.Fatalf("necessary output option rejected: %v: %v", argv, err)
		}
	}
	if _, err := parseArguments([]string{"log", "--pretty"}); err == nil {
		t.Fatal("log should use compact JSON or JSON Lines")
	}
}
