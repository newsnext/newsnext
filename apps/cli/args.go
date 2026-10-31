package main

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"
)

type arguments struct {
	Command       string
	Values        map[string]string
	Flags         map[string]bool
	Positionals   []string
	Timeout       time.Duration
	Help, Version bool
}

var booleanFlags = map[string]bool{"production": true, "pretty": true, "force": true}
var stringFlags = map[string]bool{"config-dir": true, "db": true, "ipc-name": true, "timeout": true, "preset": true, "current-dir": true}

func parseArguments(argv []string) (arguments, error) {
	a := arguments{Values: map[string]string{}, Flags: map[string]bool{}, Timeout: 60 * time.Second}
	var words []string
	for i := 0; i < len(argv); i++ {
		word := argv[i]
		if word == "--" {
			words = append(words, argv[i+1:]...)
			break
		}
		if word == "--help" || word == "-h" {
			a.Help = true
			continue
		}
		if word == "--version" || word == "-v" {
			a.Version = true
			continue
		}
		if strings.HasPrefix(word, "-") {
			if !strings.HasPrefix(word, "--") {
				return a, fmt.Errorf("Unknown option: %s", word)
			}
			key, value, hasValue := strings.Cut(word[2:], "=")
			prefix := len(words) == 0 || (len(words) == 1 && words[0] == "insight")
			if prefix && key != "config-dir" && key != "production" && key != "db" && key != "ipc-name" && key != "pretty" && key != "timeout" {
				return a, fmt.Errorf("Unknown option before command: --%s", key)
			}
			if booleanFlags[key] {
				flag := true
				if hasValue {
					var err error
					flag, err = strconv.ParseBool(value)
					if err != nil {
						return a, fmt.Errorf("Invalid value for --%s", key)
					}
				}
				a.Flags[key] = flag
			} else if stringFlags[key] {
				if !hasValue {
					i++
					if i >= len(argv) || strings.HasPrefix(argv[i], "--") {
						return a, fmt.Errorf("Missing value for --%s", key)
					}
					value = argv[i]
				}
				a.Values[key] = value
			} else {
				return a, fmt.Errorf("Unknown option: --%s", key)
			}
		} else {
			words = append(words, word)
		}
	}
	if len(words) == 0 {
		a.Help = true
		return a, nil
	}
	a.Command = words[0]
	if strings.Contains(a.Command, ".") {
		return a, fmt.Errorf("Unknown command: %s", a.Command)
	}
	words = words[1:]
	if a.Command == "insight" {
		if len(words) == 0 {
			if a.Help {
				return a, nil
			}
			return a, errors.New("Missing Insight command")
		}
		a.Command += "." + words[0]
		words = words[1:]
	}
	allowed := map[string]bool{"config-dir": true, "production": true, "db": true, "ipc-name": true}
	count := 0
	variadic := false
	switch a.Command {
	case "start", "restart", "stop", "status":
		allowed["pretty"] = true
		allowed["timeout"] = true
	case "doctor":
		allowed["pretty"] = true
		allowed["timeout"] = true
	case "log", "__sdk":
		allowed["timeout"] = true
	case "eval":
		allowed["timeout"] = true
		allowed["pretty"] = true
		count = 1
	case "insight.list", "insight.validate":
		allowed["timeout"] = true
		allowed["pretty"] = true
		if a.Command == "insight.validate" {
			count = 1
		}
	case "insight.create":
		allowed["timeout"] = true
		allowed["pretty"] = true
		allowed["preset"] = true
		allowed["force"] = true
		count = 1
	case "install-native-host":
		allowed = map[string]bool{"production": true, "pretty": true, "current-dir": true}
		variadic = true
	case "native-host":
		variadic = true
	default:
		return a, fmt.Errorf("Unknown command: %s", strings.ReplaceAll(a.Command, ".", " "))
	}
	for key := range a.Values {
		if !allowed[key] {
			return a, fmt.Errorf("--%s is not supported by %s", key, a.Command)
		}
	}
	for key := range a.Flags {
		if !allowed[key] {
			return a, fmt.Errorf("--%s is not supported by %s", key, a.Command)
		}
	}
	if !variadic && len(words) > count {
		return a, fmt.Errorf("Unexpected argument: %s", words[count])
	}
	if a.Command == "insight.create" && len(words) == 0 && !a.Help {
		return a, errors.New("Missing required positional: id")
	}
	if preset, ok := a.Values["preset"]; ok && preset != "live-card" && preset != "data-only" && preset != "word-cloud" && preset != "custom" {
		return a, errors.New("Invalid value for --preset")
	}
	if family, ok := a.Values["current-dir"]; ok && family != "chromium-based" && family != "firefox-based" {
		return a, errors.New("Invalid value for --current-dir")
	}
	if _, ok := a.Values["current-dir"]; ok && len(words) > 0 {
		return a, errors.New("--current-dir conflicts with browser selection")
	}
	if seconds, ok := a.Values["timeout"]; ok {
		value, err := strconv.ParseFloat(seconds, 64)
		if err != nil || !(value > 0 && value <= 600) || value*1000 < .5 {
			return a, errors.New("timeout must be between 0 and 600 seconds")
		}
		a.Timeout = time.Duration(value*1000+.5) * time.Millisecond
	}
	a.Positionals = words
	return a, nil
}

const usage = `NewsNext App command-line tools

Usage: newsnext [connection options] <command> [options]

Commands:
  start                      Open the App and resume automatic startup
  restart                    Restart the running App's daemon
  stop                       Stop the App's daemon
  status                     Read status without starting the App
  doctor                     Diagnose the App and browser registration
  log                        Follow daemon logs across restarts
  eval [script]              Execute JavaScript with the App's SDK client (or stdin)
  insight list               List installed Insights
  insight create <id>        Scaffold an Insight (--preset, --force)
  insight validate [id]      Validate one or all Insights
  install-native-host [...]  Register browser bridges

Connection options:
  --config-dir PATH  --production  --db PATH  --ipc-name NAME
Options: --pretty  --timeout SECONDS  --help  --version
Insight: --preset live-card|data-only|word-cloud|custom (default live-card), --force
Browser bridge: chrome, chromium, edge, firefox, ego-lite, dia, arc, quark
  --current-dir chromium-based|firefox-based
`
