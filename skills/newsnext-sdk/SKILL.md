---
name: newsnext-sdk
description: Query NewsNext history, manage Boards and LiveCards, and develop Sources, Widgets and Plugins through the CLI and SDK.
---

# NewsNext SDK

Run trusted JavaScript with `newsnext eval`. Use the injected `client` to
access NewsNext. To [test website requests](references/source-authoring.md#test-requests),
run a Feed with `client.run()`. Eval has no `ctx` or global `fetch`.
Eval can change NewsNext data and run Feeds, Widgets and Plugin Actions. For file input,
read the file outside eval and pass its content as data.

```sh
newsnext eval 'return await client.actions.board.list()'
```

Use `newsnext <command> --help` for options and `newsnext status` / `newsnext doctor`
for connections. Read local `paths` from `newsnext status --json` or `client.status()`.
Logs use `newsnext log --limit 20`; add `--follow` for continuous output.

## Read by task

Read only the relevant reference or section. Links are relative to this file;
search schemas for the needed field.

| Task                                              | Reference                                                                                   |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Board, LiveCard, or LiveWidget operations         | [Common Actions and discovery](references/sdk.md#actions)                                   |
| History search, daily digests, or ranking changes | [History](references/history.md): publication time versus collection time                   |
| SDK execution, snapshots, caching, or OPML import | [SDK](references/sdk.md)                                                                    |
| Discover a Feed from a website or author a Source | [Feed workflow](references/source-authoring.md)                                             |
| Create, validate, or install a Widget             | [Widget workflow](references/widget-authoring.md)                                           |
| Add an interactive Widget Action                  | [LiveWidget state and Actions](references/widget-authoring.md#livewidget-state-and-actions) |
| Register an Action for use across Widgets         | [Plugin workflow](references/plugins.md)                                                    |

## Mutations

When a user identifies a Board or LiveCard by name, resolve it to a unique ID
before mutating it. Update only the requested fields and verify the affected
entity returned by the Action.

Installing a Widget mutates a Board. If the user did not name a target Board,
list the Boards and ask which one to install into.
