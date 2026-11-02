---
name: newsnext-sdk
description: Use the NewsNext CLI and TypeScript SDK to query history, manage Boards and LiveCards, invoke or author Actions and local plugins, and create, validate, or test Feeds and Insights, including discovering a Feed from a website URL.
---

# NewsNext SDK

Use this skill to complete NewsNext tasks through the SDK. Read this guide with
`newsnext skill` and its linked references with `newsnext skill <path>`.
Read only the references needed for the task.

```sh
newsnext skill references/sdk.md
newsnext skill references/actions.md
```

Use `newsnext <command> --help` for command options.

Run SDK scripts with `newsnext eval`. A `client` variable is ready to use:

```sh
newsnext eval 'return await client.actions.board.list()'
```

Scripts are async function bodies: use `await`, return the final value for JSON
output, and use `await import(...)` for modules. Read
[references/sdk.md](references/sdk.md) for client, Action, and history usage.
Call `client.actions.<domain>.<method>` using the signatures in the generated
[Actions catalog](references/actions.md). Use `history.export()` for complete
observations.
Discover available Feeds with `client.actions.feed.list()`.
Use `client.plugins.list()` to discover locally installed packages and
`client.plugins.actions()` / `client.plugins.execute()` for their Actions; see
[SDK reference](references/sdk.md#local-capabilities-and-plugins). When authoring
portable packages, read the generated [Plugin](references/schemas/plugin.json)
and [Action](references/schemas/action.json) schemas.

When a user identifies a Board or LiveCard by name, resolve it to a unique ID
before mutating it. Apply the requested change through its Action: mutations
return the affected entity, so verify the returned value. Update only the
requested fields.

When authoring an Insight, follow the template and preset contracts in
[references/insight-authoring.md](references/insight-authoring.md). Validate with
`newsnext insight validate <insightId>` before installing, then test the data
pipeline through `newsnext eval` and `client.liveWidgets.data()` with explicit
parameters and card IDs as needed. Read the generated
[Insight](references/schemas/insight.json) and
[parameter](references/schemas/params.json) schemas for manifest fields.

Installing an Insight mutates a Board. If the user did not name a target Board,
list the Boards and ask which one to install into.
Resolve the chosen Board to a unique ID, install, then assert on the returned
placement to verify the result.

Read [references/source-authoring.md](references/source-authoring.md) for Feed
discovery, implementation, and verification. Read the generated
[Feed](references/schemas/source.json) and
[parameter](references/schemas/params.json) schemas for manifest fields.

For connection problems, use `newsnext status` and `newsnext doctor`; see
[command reference](references/commands.md). In this repository, run
`bun run cli <args>` from the app checkout instead of the installed `newsnext`.
