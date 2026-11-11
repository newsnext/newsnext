package main

import (
	"errors"
	"fmt"
	"io"
	"strconv"
	"time"

	"github.com/spf13/cobra"
	"github.com/spf13/pflag"
)

type arguments struct {
	Command     string
	Values      map[string]string
	Flags       map[string]bool
	Positionals []string
	Timeout     time.Duration
	Help        string
	Version     bool
	Structured  bool
}

func parseArguments(argv []string) (arguments, error) {
	return parseCommandArguments(cliCommand(), argv)
}

func parseCommandArguments(root *cobra.Command, argv []string) (arguments, error) {
	a := arguments{Values: map[string]string{}, Flags: map[string]bool{}, Timeout: 60 * time.Second}
	root.SetArgs(append([]string{}, argv...))
	root.SetOut(io.Discard)
	root.SetErr(io.Discard)
	var selected *cobra.Command
	root.SetHelpFunc(func(command *cobra.Command, _ []string) {
		selected = command
		a.Help = renderHelp(command)
	})
	command, err := root.ExecuteC()
	var helpFailure *helpError
	if errors.As(err, &helpFailure) {
		command = helpFailure.command
	}
	if selected != nil {
		command = selected
	}
	if command == nil {
		command = root
	}
	a.Command = commandID(command)
	a.Structured = a.Command != "" && command.Flags().Lookup("json") != nil
	a.Positionals = command.Flags().Args()
	// Parent-local flags support connection/output options before a subcommand.
	// The selected command still determines which of those options are allowed.
	var collect func(*cobra.Command)
	collect = func(current *cobra.Command) {
		if current.HasParent() {
			collect(current.Parent())
		}
		current.Flags().Visit(func(flag *pflag.Flag) {
			switch flag.Name {
			case "help":
			case "version":
				a.Version = flag.Value.String() == "true"
			default:
				if flag.Value.Type() == "bool" {
					a.Flags[flag.Name] = flag.Value.String() == "true"
				} else {
					a.Values[flag.Name] = flag.Value.String()
				}
				if err == nil && !supportsFlag(command, flag.Name) {
					err = fmt.Errorf("--%s is not supported by %s", flag.Name, command.CommandPath())
				}
			}
		})
	}
	collect(command)
	if a.Version {
		a.Structured = false
		for _, name := range []string{"json", "pretty"} {
			if _, supplied := a.Flags[name]; supplied && err == nil {
				err = fmt.Errorf("--%s is not supported by --version", name)
			}
		}
	}
	if err != nil {
		return a, err
	}
	if seconds, ok := a.Values["timeout"]; ok {
		value, parseError := strconv.ParseFloat(seconds, 64)
		if parseError != nil || !(value >= .001 && value <= 600) {
			return a, fmt.Errorf("--timeout must be between 0.001 and 600 seconds")
		}
		a.Timeout = time.Duration(value*1000+.5) * time.Millisecond
	}
	if preset, ok := a.Values["preset"]; ok && preset != "live-card" && preset != "data-only" && preset != "word-cloud" && preset != "custom" && preset != "view-only" {
		return a, fmt.Errorf("invalid value for --preset: choose live-card, data-only, word-cloud, custom or view-only")
	}
	if limit, ok := a.Values["limit"]; ok {
		value, parseError := strconv.Atoi(limit)
		if parseError != nil || value < 0 || value > 500 {
			return a, fmt.Errorf("--limit must be between 0 and 500")
		}
	}
	if family, ok := a.Values["current-dir"]; ok {
		if family != "chromium-based" && family != "firefox-based" {
			return a, fmt.Errorf("invalid value for --current-dir: choose chromium-based or firefox-based")
		}
		if len(a.Positionals) > 0 {
			return a, fmt.Errorf("--current-dir conflicts with browser selection")
		}
	}
	if a.Flags["registered"] && (len(a.Positionals) > 0 || a.Values["current-dir"] != "") {
		return a, fmt.Errorf("--registered conflicts with browser selection and --current-dir")
	}
	return a, nil
}
