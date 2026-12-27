package cli

import (
	"fmt"
	"io"
	"os"
	"strings"
	"text/tabwriter"

	"github.com/MoeForge/moego/json"
	"newsnext/cli/internal/ipc"
)

func terminalOutput(output io.Writer) bool {
	file, ok := output.(*os.File)
	if !ok {
		return false
	}
	info, err := file.Stat()
	return err == nil && info.Mode()&os.ModeCharDevice != 0
}

func jsonOutput(args arguments, terminal bool) bool {
	if !args.Structured {
		return false
	}
	if args.Flags["pretty"] {
		return true
	}
	if enabled, explicit := args.Flags["json"]; explicit {
		return enabled
	}
	return !terminal && args.Command != "status"
}

// Eval owns its output, and hidden commands own their wire formats.
func explicitJSON(args arguments) bool {
	return args.Structured && (args.Flags["json"] || args.Flags["pretty"])
}

func printCommandError(output io.Writer, args arguments, err error) error {
	if explicitJSON(args) {
		return printJSON(output, map[string]any{"error": map[string]string{"message": err.Error()}}, args.Flags["pretty"])
	}
	_, writeError := fmt.Fprintf(output, "Error: %s\n", err)
	return writeError
}

func printResult(output io.Writer, args arguments, config configuration, value any) error {
	if jsonOutput(args, terminalOutput(output)) {
		return printJSON(output, value, args.Flags["pretty"])
	}
	return printSummary(output, args.Command, value, config)
}

type statusReport struct {
	PID         int    `json:"pid"`
	Version     string `json:"daemonVersion"`
	WebURL      string `json:"webUrl"`
	SourceCount int    `json:"sourceCount"`
	Paths       struct {
		Config, Sources, Widgets string
	} `json:"paths"`
	DefaultBrowserConnectionID *string `json:"defaultBrowserConnectionId"`
	Browsers                   []struct {
		ID               string `json:"id"`
		Browser          string `json:"browser"`
		Name             string `json:"name"`
		ExtensionVersion string `json:"extensionVersion"`
		Connected        bool   `json:"connected"`
	} `json:"browsers"`
}

func statusSummary(output io.Writer, status statusReport, config configuration) {
	channel := "development"
	if config.Production {
		channel = "production"
	}
	fmt.Fprintf(output, "NewsNext Server is running (%s).\n\n", channel)
	fmt.Fprintf(output, "Version\t%s\nPID\t%d\n", status.Version, status.PID)
	web := status.WebURL
	if web == "" {
		web = "Disabled"
	}
	fmt.Fprintf(output, "Web\t%s\nConfig\t%s\nSources\t%s (%d local)\nWidgets\t%s\n", web, status.Paths.Config, status.Paths.Sources, status.SourceCount, status.Paths.Widgets)
	connected := 0
	for _, browser := range status.Browsers {
		if browser.Connected {
			connected++
		}
	}
	fmt.Fprintf(output, "\nBrowsers\t%d connected\n", connected)
	for _, browser := range status.Browsers {
		state := "connected"
		if !browser.Connected {
			state = "disconnected"
		}
		if status.DefaultBrowserConnectionID != nil && *status.DefaultBrowserConnectionID == browser.ID {
			state += ", default"
		}
		if browser.Name != "" {
			browser.Browser += " · " + browser.Name
		}
		id := browser.ID
		if len(id) > 8 {
			id = id[:8]
		}
		fmt.Fprintf(output, "  %s\t%s (%s) · %s\n", browser.Browser, browser.ExtensionVersion, id, state)
	}
	if connected == 0 {
		fmt.Fprintln(output, "  Enable the NewsNext extension in a browser to connect it.")
	}
}

func printSummary(output io.Writer, command string, value any, config configuration) error {
	data, err := ipc.Encode(value)
	if err != nil {
		return err
	}
	var result strings.Builder
	rows := tabwriter.NewWriter(&result, 0, 0, 2, ' ', 0)
	switch command {
	case "start", "restart", "status":
		var status statusReport
		if err := json.Unmarshal(data, &status); err != nil {
			return err
		}
		statusSummary(rows, status, config)
	case "stop":
		fmt.Fprintln(rows, "NewsNext Server is stopped.\nOpen the App or run 'newsnext start' to resume.")
	case "doctor":
		var report struct {
			Runtime struct {
				Name, Version string
			}
			Platform, Database, ConfigDirectory string
			Daemon                              json.RawMessage
			CommandsError                       string
			Commands                            []struct {
				Command, Path string
				Available     bool
				UsedBy        []string
			}
			NativeHosts []struct {
				Browser, Path, Error string
				Present, Valid       bool
			}
		}
		if err := json.Unmarshal(data, &report); err != nil {
			return err
		}
		fmt.Fprint(rows, "NewsNext diagnostics\n\n")
		fmt.Fprintf(rows, "Config\t%s\nDatabase\t%s\nCLI runtime\t%s %s (%s)\n", report.ConfigDirectory, report.Database, report.Runtime.Name, strings.TrimPrefix(report.Runtime.Version, report.Runtime.Name), report.Platform)
		var daemon struct {
			PID    int
			WebURL string `json:"webUrl"`
			Error  string
		}
		if err := json.Unmarshal(report.Daemon, &daemon); err != nil {
			return err
		}
		if daemon.Error != "" {
			fmt.Fprintf(rows, "\nServer\tUnavailable\n  %s\n  Open the matching App or run 'newsnext start'.\n", daemon.Error)
		} else {
			fmt.Fprintf(rows, "\nServer\tRunning (PID %d)\n", daemon.PID)
			if daemon.WebURL != "" {
				fmt.Fprintf(rows, "Web\t%s\n", daemon.WebURL)
			}
		}
		fmt.Fprintln(rows, "\nLocal commands")
		switch {
		case daemon.Error != "":
			fmt.Fprintln(rows, "  Skipped while the server is unavailable.")
		case report.CommandsError != "":
			fmt.Fprintf(rows, "  Check unavailable: %s\n", report.CommandsError)
		case len(report.Commands) == 0:
			fmt.Fprintln(rows, "  No commands declared.")
		default:
			missing := false
			for _, item := range report.Commands {
				state := item.Path
				if !item.Available {
					state = "Missing"
					missing = true
				}
				fmt.Fprintf(rows, "  %s\t%s\n    Used by %s\n", item.Command, state, strings.Join(item.UsedBy, ", "))
			}
			if missing {
				fmt.Fprintln(rows, "  Check the server's PATH and install any missing tools.")
			}
		}
		fmt.Fprintln(rows, "\nBrowser bridges")
		needsRegistration := false
		for _, host := range report.NativeHosts {
			state := "Registered"
			switch {
			case !host.Present:
				state = "Not registered"
				needsRegistration = true
			case !host.Valid:
				state = "Invalid registration"
				needsRegistration = true
			}
			fmt.Fprintf(rows, "  %s\t%s\n", host.Browser, state)
			if host.Present && !host.Valid {
				fmt.Fprintf(rows, "    %s\n", host.Path)
				if host.Error != "" {
					fmt.Fprintf(rows, "    %s\n", host.Error)
				}
			}
		}
		if needsRegistration {
			fmt.Fprintln(rows, "\nTo register a browser: newsnext install-native-host <browser>")
		}
	case "widget.list", "widget.validate":
		var widgets []struct {
			ID, Title, Directory, Error string
			Valid                       bool
		}
		if err := json.Unmarshal(data, &widgets); err != nil {
			return err
		}
		if len(widgets) == 0 {
			fmt.Fprintln(rows, "No Widgets installed.\nCreate one with 'newsnext widget create <id>'.")
			break
		}
		width := len("ID")
		for _, widget := range widgets {
			width = max(width, len(widget.ID))
		}
		fmt.Fprintf(rows, "%-*s  %-7s  %s\n", width, "ID", "STATUS", "TITLE")
		invalid := 0
		for _, widget := range widgets {
			state := "Valid"
			if !widget.Valid {
				state = "Invalid"
				invalid++
			}
			fmt.Fprintf(rows, "%-*s  %-7s  %s\n", width, widget.ID, state, widget.Title)
			if command == "widget.list" {
				fmt.Fprintf(rows, "  %s\n", widget.Directory)
			}
			if widget.Error != "" {
				fmt.Fprintf(rows, "  %s\n", widget.Error)
			}
		}
		fmt.Fprintf(rows, "\n%d Widgets, %d invalid.\n", len(widgets), invalid)
	case "widget.preview":
		var preview struct {
			URL string `json:"url"`
		}
		if err := json.Unmarshal(data, &preview); err != nil {
			return err
		}
		fmt.Fprintln(rows, preview.URL)
	case "widget.create":
		var widget struct {
			ID, Directory string
			Files         []string
		}
		if err := json.Unmarshal(data, &widget); err != nil {
			return err
		}
		fmt.Fprintf(rows, "Created Widget '%s'.\n\nDirectory\t%s\n", widget.ID, widget.Directory)
		for _, file := range widget.Files {
			fmt.Fprintf(rows, "  %s\n", file)
		}
		fmt.Fprintf(rows, "\nValidate with 'newsnext widget validate %s'.\n", widget.ID)
	case "install-native-host":
		var registration struct {
			Launcher  string
			Manifests []string
		}
		if err := json.Unmarshal(data, &registration); err != nil {
			return err
		}
		if len(registration.Manifests) == 0 {
			fmt.Fprintln(rows, "No registered browser bridges to refresh.")
		} else {
			fmt.Fprint(rows, "Registered browser bridge.\n\n")
			fmt.Fprintf(rows, "Executable\t%s\n", registration.Launcher)
			for _, path := range registration.Manifests {
				fmt.Fprintf(rows, "Manifest\t%s\n", path)
			}
			fmt.Fprintln(rows, "\nEnable the NewsNext extension in the browser, then run 'newsnext status'.")
		}
	default:
		return fmt.Errorf("no summary defined for %s", command)
	}
	if err := rows.Flush(); err != nil {
		return err
	}
	return ipc.WriteAll(output, []byte(result.String()))
}

func commandError(err error, args arguments, config configuration) error {
	command := "newsnext"
	if config.Production && !config.Build.Production {
		command += " --production"
	}
	if ipc.Unavailable(err) {
		return fmt.Errorf("Cannot connect to the NewsNext Server.\nConfig: %s\nOpen the matching App or run '%s start'.\nRun '%s doctor' with the same connection options for details.\n\n%w", config.Root, command, command, err)
	}
	if ipc.ErrorInfo(err)["code"] == "TIMEOUT" {
		if args.Command == "start" {
			return fmt.Errorf("The App did not respond within the startup deadline.\nRun '%s doctor' with the same connection options for details.\n\n%w", command, err)
		}
		return fmt.Errorf("The request timed out.\nRun '%s status' with the same connection options to check the Server.\nUse --timeout to adjust the request deadline (maximum 600 seconds).\n\n%w", command, err)
	}
	return err
}
