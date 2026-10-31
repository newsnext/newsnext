# NewsNext CLI command reference

Install the command from the desktop App's **NewsNext → Install Command Line
Tool…** menu. The launcher uses that App's bundled CLI and Bun runtime.
Use `newsnext <command> --help` for flags and arguments.

## Available commands

Registry management is temporarily disabled. Maintain Sources in the daemon
configuration's `sources/` directory and discover them through
`client.actions.feed.list()`. The app does not bundle Feed definitions.

- `start`: open the App window, resuming after an explicit stop or quit.
- `restart`: restart the running App's daemon in place.
- `stop`: stop the daemon; open the App or run `start` to resume.
- `status`: read the daemon PID, Web URL, Feed/Insight directories and browser
  connections without starting the App.
- `log`: follow logs across daemon restarts.
- `doctor`: report the Bun runtime, configuration/database paths, daemon status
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
- `--pretty` formats JSON for commands that support it, including `eval` and
  `doctor`; `status --pretty` selects the full JSON status report. Connection
  and request options may appear before or after the command; command-specific
  options follow their command. Unsupported flags are rejected.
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
