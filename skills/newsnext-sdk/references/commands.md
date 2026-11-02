# NewsNext CLI command reference

Install the command from **Settings → Connections** in NewsNext.
Start with `newsnext skill` for the agent guide and read linked references with
`newsnext skill <path>`. Use `newsnext <command> --help` for command options.

## Available commands

Registry management is temporarily disabled. Maintain Sources in the daemon
configuration's `sources/` directory and discover them through
`client.actions.feed.list()`. The app does not bundle Feed definitions.

- `start`: open the App window, resuming after an explicit stop or quit.
- `skill [reference]`: read the agent guide or one of its references without
  connecting to the Server.
- `install-skill [directory]`: link the skill into both `~/.agents/skills` and
  `~/.claude/skills`. Supplying a directory links only there. Existing links to
  the same skill are kept; use `--force` to replace conflicting links.
- `restart`: restart the running App's NewsNext Server in place.
- `stop`: stop the App and its Server; open the App or run `start` to resume.
- `status`: read the daemon PID, Web URL, Feed/Insight directories and browser
  connections without starting the App.
- `log`: follow logs across daemon restarts.
- `doctor`: report the Go CLI runtime, configuration/database paths, Server status
  and Native Messaging registrations.
- `insight create`: scaffold an Insight directory with a preset manifest.
- `insight list`: list installed Insights.
- `insight validate`: statically validate Insight manifests. Execute data pipelines
  and supply parameters through `eval` and `client.liveWidgets.data()`.
- `eval`: run an async JavaScript function body with a preconfigured NewsNext
  `client` variable. Its returned value is printed as JSON.
- `install-native-host`: register the App CLI as a Native Messaging host.

## Conventions

- Web access, listening port and LAN password belong to App Settings > Connections.
- Release Apps select production configuration automatically. `--config-dir`,
  `--db` and `--ipc-name` are explicit connection overrides for development/debugging.

- Commands that contact a selected browser require the daemon and browser
  extension to be connected. Start with `newsnext status` and use
  `newsnext doctor` when connectivity fails.
- `status` prints a text summary by default. Other structured commands print
  summaries in a terminal and retain JSON when piped. `--json` explicitly selects
  JSON; `--pretty` selects indented JSON. Both include the full result.
  `eval` retains its script stdout/stderr and supports `--pretty`, not `--json`.
  Connection and request options may appear before or after the command;
  command-specific options follow their command. Unsupported flags are rejected.
- The standalone Go CLI connects to the App over IPC. Use `newsnext <command> --help` for usage.
  SDK transport and Native Messaging entrypoints are internal and absent from
  the public command list.
- Offline database inspection/snapshots and standalone daemon startup are
  repository development tools.
- Each `eval` invocation starts a fresh runtime; variables do not persist
  between calls. Keep `eval` output small by returning only needed fields.

## Business operations through eval

Keep structured input in JavaScript rather than CLI options:

```sh
newsnext eval 'return await client.localActions.list()'
newsnext eval 'return await client.localActions.execute("greet", { name: "Ada" })'
newsnext eval 'return await client.plugins.execute("example.greet", { name: "Ada" })'
newsnext eval 'return await client.history.search({ keyword: "example", limit: 10 })'
newsnext eval 'return await client.liveWidgets.data({ insightId: "digest", params: { limit: 20 } })'
```

For an uninstalled local Action, use
`client.localActions.runDirectory("/absolute/path/to/action", input)`.
