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
	for _, argv := range [][]string{{"help", "status", "extra"}, {"log", "--json"}, {"__sdk", "--json"}, {"__sdk", "extra"}, {"native-host", "--json"}, {"eval", "--json"}, {"status", "--timeout", "0.0001"}} {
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
	} {
		args := arguments{Command: example.command, Flags: example.flags}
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
	value := json.RawMessage(`{"pid":42,"daemonVersion":"1.0.0","browsers":[{"id":"selected","browser":"chrome","extensionVersion":"1.0","connected":true},{"id":"offline","browser":"firefox","connected":false}],"selectedBrowserId":"selected"}`)
	var output bytes.Buffer
	if err := printSummary(&output, "status", value, configuration{Production: true, Root: "/config"}); err != nil {
		t.Fatal(err)
	}
	for _, text := range []string{"production", "1 connected", "connected, selected", "disconnected", "Disabled", "/config"} {
		if !strings.Contains(output.String(), text) {
			t.Errorf("missing %q in status: %s", text, &output)
		}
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
