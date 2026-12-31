package cli

import (
	"fmt"
	"io"
	"strings"
	"text/tabwriter"

	"github.com/spf13/cobra"
	"github.com/spf13/pflag"
	"newsnext/server/protocol"
)

func widgetPresetChoices() string {
	presets := protocol.WidgetCreatePresets()
	last := len(presets) - 1
	return strings.Join(presets[:last], ", ") + " or " + presets[last]
}

func cliCommand() *cobra.Command {
	_, manifest := executableBundle()
	return commandTree(!manifest.Production)
}

func commandTree(development bool) *cobra.Command {
	root := &cobra.Command{
		Use: "newsnext", Short: "Manage NewsNext",
		Example:       "newsnext install-skill\nnewsnext status\nnewsnext eval 'return await client.help()'",
		SilenceErrors: true, SilenceUsage: true, TraverseChildren: true, SuggestionsMinimumDistance: 2,
		Args: groupArguments, RunE: showHelp,
		CompletionOptions: cobra.CompletionOptions{DisableDefaultCmd: true},
	}
	flags := root.PersistentFlags()
	if development {
		flags.Bool("production", false, "Use production settings")
		flags.String("config-dir", "", "Configuration directory `path`")
		flags.String("db", "", "Database `path`")
		flags.String("ipc-name", "", "IPC endpoint `name`")
	}
	flags.BoolP("version", "v", false, "Show version")
	resultFlags(root, true, true, true)

	add := func(parent *cobra.Command, use, summary, notes, examples string, args cobra.PositionalArgs) *cobra.Command {
		command := &cobra.Command{Use: use, Short: summary, Long: notes, Example: examples, Args: args, SuggestionsMinimumDistance: 2, RunE: func(*cobra.Command, []string) error { return nil }}
		parent.AddCommand(command)
		return command
	}
	installSkill := add(root, "install-skill [directory]", "Install the agent skill", "Links newsnext-sdk into ~/.agents/skills and ~/.claude/skills by default.\nA supplied directory replaces both defaults.", "newsnext install-skill\nnewsnext install-skill --force", cobra.MaximumNArgs(1))
	installSkill.Flags().Bool("force", false, "Replace an existing link")
	start := add(root, "start", "Open NewsNext", "", "newsnext start", cobra.NoArgs)
	restart := add(root, "restart", "Restart the server", "Desktop clients reconnect automatically.", "newsnext restart", cobra.NoArgs)
	stop := add(root, "stop", "Stop the server", "Desktop clients remain open. Open NewsNext or run start to resume.", "newsnext stop", cobra.NoArgs)
	status := add(root, "status", "Show status and browser connections", "", "newsnext status\nnewsnext status --json", cobra.NoArgs)
	doctor := add(root, "doctor", "Check the server, local commands and browser setup", "", "newsnext doctor", cobra.NoArgs)
	log := add(root, "log", "Show recent server logs", "Shows the latest 50 entries by default. --follow streams new entries across restarts.\nWith --follow, JSON output uses one entry per line (JSON Lines). Press Ctrl-C to stop.", "newsnext log\nnewsnext log --limit 20 --json\nnewsnext log --follow", cobra.NoArgs)
	log.Flags().Bool("follow", false, "Keep streaming new entries")
	log.Flags().Int("limit", 50, "Recent entry `count` (0 to 500)")
	eval := add(root, "eval [script]", "Run JavaScript with the NewsNext SDK", "Use client.help() to discover methods, client.help({ path: \"board.create\" }) for examples and client.feed.debug(...) or client.widget.debug(...) to test loaders.\nEval has no filesystem, local imports or fetch. Only run trusted scripts.\nThey can modify NewsNext data and run installed Feeds, Widgets and Plugin Actions.\nReturn a value to print it as JSON.", "newsnext eval 'return await client.help()' --pretty\nnewsnext eval < ./script.js", cobra.MaximumNArgs(1))
	widget := add(root, "widget", "Manage Widgets", "", "newsnext widget list\nnewsnext widget create digest --preset custom\nnewsnext widget validate digest", groupArguments)
	widget.RunE = showHelp
	list := add(widget, "list", "List installed Widgets", "", "newsnext widget list\nnewsnext widget list --json", cobra.NoArgs)
	create := add(widget, "create <id>", "Create a Widget", "", "newsnext widget create digest\nnewsnext widget create dashboard --preset custom", cobra.ExactArgs(1))
	create.Flags().String("preset", "", "Preset `name`: "+widgetPresetChoices())
	create.Flags().Bool("force", false, "Overwrite existing files")
	preview := add(widget, "preview <id>", "Print the local Widget preview URL", "Open the URL in a browser with Web access enabled. Previews have no saved placement.", "newsnext widget preview clock", cobra.ExactArgs(1))
	validate := add(widget, "validate [id]", "Validate Widget manifests", "Omit the ID to check all Widgets. Does not run data scripts.\nExits with code 1 if any manifest is invalid.", "newsnext widget validate\nnewsnext widget validate digest", cobra.MaximumNArgs(1))
	install := add(root, "install-native-host [browser ...]", "Set up browser connections", "Open NewsNext first. Choose browsers or use --current-dir.\nBrowsers: "+strings.Join(presetBrowserIDs(), ", ")+".", "newsnext install-native-host chrome firefox\nnewsnext install-native-host brave zen", cobra.ArbitraryArgs)
	install.Flags().String("current-dir", "", "Write a host manifest here for `family`: chromium-based or firefox-based")
	install.Flags().Bool("registered", false, "Refresh existing NewsNext browser registrations")
	native := add(root, "native-host", "", "", "", cobra.NoArgs)
	native.Hidden = true
	for _, command := range []*cobra.Command{status, doctor, widget, list, validate, preview} {
		resultFlags(command, true, true, true)
	}
	for _, command := range []*cobra.Command{start, restart, stop, create} {
		resultFlags(command, true, false, false)
	}
	resultFlags(eval, true, false, true)
	resultFlags(log, true, true, false)
	root.SetHelpFunc(func(command *cobra.Command, _ []string) { fmt.Fprint(command.OutOrStdout(), renderHelp(command)) })
	// Resolve help through the same command tree and flag definitions. Cobra's
	// default help command reports unknown topics on stdout with a successful exit.
	root.SetHelpCommand(&cobra.Command{
		Use: "help [command]", Short: "Show general or command help", DisableFlagParsing: true,
		RunE: func(_ *cobra.Command, args []string) error {
			command, rest, err := root.Find(args)
			if err != nil {
				return err
			}
			if command.Name() == "help" {
				if err := cobra.NoArgs(command, rest); err != nil {
					return err
				}
				return root.Help()
			}
			command.InitDefaultHelpFlag()
			if err := command.ParseFlags(rest); err != nil {
				return &helpError{command: command, cause: err}
			}
			positionals := command.Flags().Args()
			if len(positionals) > 0 {
				if err := command.ValidateArgs(positionals); err != nil {
					return &helpError{command: command, cause: err}
				}
			}
			return command.Help()
		},
	})
	root.InitDefaultHelpCmd()
	return root
}

func resultFlags(command *cobra.Command, timeout, json, pretty bool) {
	flags := command.Flags()
	if timeout {
		flags.String("timeout", "60", "Timeout in `seconds` (0.001 to 600)")
	}
	if json {
		flags.Bool("json", false, "Output JSON (false selects text)")
	}
	if pretty {
		flags.Bool("pretty", false, "Output indented JSON")
	}
}

func showHelp(command *cobra.Command, _ []string) error { return command.Help() }

func groupArguments(command *cobra.Command, args []string) error {
	if err := cobra.NoArgs(command, args); err != nil {
		message := err.Error()
		if suggestions := command.SuggestionsFor(args[0]); len(suggestions) > 0 {
			message += "\n\nDid you mean this?\n  " + strings.Join(suggestions, "\n  ")
		}
		return fmt.Errorf("%s", message)
	}
	return nil
}

type helpError struct {
	command *cobra.Command
	cause   error
}

func (err *helpError) Error() string { return err.cause.Error() }
func (err *helpError) Unwrap() error { return err.cause }

func commandID(command *cobra.Command) string {
	if !command.HasParent() {
		return ""
	}
	return strings.ReplaceAll(strings.TrimPrefix(command.CommandPath(), "newsnext "), " ", ".")
}

func renderHelp(command *cobra.Command) string {
	command.InitDefaultHelpFlag()
	command.Flags().Lookup("help").Usage = "Show command help"
	var result strings.Builder
	fmt.Fprintf(&result, "%s - %s\n", command.CommandPath(), command.Short)
	if !command.HasParent() || command.Name() == "eval" {
		fmt.Fprintln(&result, "\nAgent skill: newsnext-sdk")
	}
	fmt.Fprintln(&result, "\nUsage:")
	if command.HasAvailableSubCommands() {
		fmt.Fprintf(&result, "  %s <command> [flags]\n", command.CommandPath())
	} else {
		fmt.Fprintf(&result, "  %s\n", command.UseLine())
	}
	if !command.HasParent() {
		fmt.Fprintln(&result, "  newsnext help [command]")
	}
	if command.HasAvailableSubCommands() {
		fmt.Fprintln(&result, "\nCommands:")
		rows := tabwriter.NewWriter(&result, 0, 0, 2, ' ', 0)
		for _, child := range command.Commands() {
			if child.IsAvailableCommand() {
				fmt.Fprintf(rows, "  %s\t%s\n", child.Use, child.Short)
			}
		}
		_ = rows.Flush()
	}
	// Cobra/pflag render option names, value types, defaults and inherited flags.
	fmt.Fprintln(&result, "\nOptions:")
	options := pflag.NewFlagSet(command.Name(), pflag.ContinueOnError)
	for _, flags := range []*pflag.FlagSet{command.LocalFlags(), command.InheritedFlags()} {
		flags.VisitAll(func(flag *pflag.Flag) {
			if supportsFlag(command, flag.Name) {
				options.AddFlag(flag)
			}
		})
	}
	result.WriteString(options.FlagUsages())
	for _, section := range []struct{ title, body string }{{"Notes", command.Long}, {"Examples", command.Example}} {
		if section.body != "" {
			fmt.Fprintf(&result, "\n%s:\n  %s\n", section.title, strings.ReplaceAll(section.body, "\n", "\n  "))
		}
	}
	return result.String()
}

func supportsFlag(command *cobra.Command, name string) bool {
	if command.Name() == "install-skill" && (name == "production" || name == "config-dir" || name == "db" || name == "ipc-name") {
		return false
	}
	if command.Name() == "install-native-host" && (name == "config-dir" || name == "db" || name == "ipc-name") {
		return false
	}
	return command.Flags().Lookup(name) != nil
}

func argumentError(output io.Writer, args arguments, err error) {
	if explicitJSON(args) {
		_ = printCommandError(output, args, err)
		return
	}
	fmt.Fprintf(output, "Error: %s\n", err)
	command := ""
	if args.Command != "" && args.Command != "help" {
		command = " " + strings.ReplaceAll(args.Command, ".", " ")
	}
	fmt.Fprintf(output, "\nRun 'newsnext%s --help' for usage.\n", command)
}
