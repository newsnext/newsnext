---
name: newsnext-sdk
description: Query NewsNext history, manage Boards and LiveCards, and develop website Feeds, Insights, Actions, and local plugins through the CLI and SDK.
---

# NewsNext SDK

Run JavaScript with `newsnext eval`; `client` is already available:

```sh
newsnext eval 'return await client.actions.board.list()'
```

Get command options with `newsnext <command> --help`; diagnose connections with
`newsnext status` or `newsnext doctor`.

`newsnext log --limit 20` reads a bounded log snapshot;
use `--follow` only when continuous output is needed.

For local files, read `paths` from `newsnext status --json` or `client.status()`.

## Read by task

Read only the relevant reference or section. Links are relative to this file;
search schemas for the needed field.

| Task | Reference |
| --- | --- |
| Board, LiveCard, or LiveWidget operations | [Common Actions and discovery](references/sdk.md#actions) |
| History search, daily digests, or ranking changes | [History](references/history.md): publication time versus collection time |
| SDK execution, snapshots, caching, or OPML import | [SDK](references/sdk.md) |
| Discover a Feed from a website or author a Source | [Feed workflow](references/source-authoring.md) |
| Create, validate, or install an Insight | [Insight workflow](references/insight-authoring.md) |
| Run or author local Actions and plugins | [Actions and plugins](references/plugins.md) |

## Mutations

When a user identifies a Board or LiveCard by name, resolve it to a unique ID
before mutating it. Update only the requested fields and verify the affected
entity returned by the Action.

Installing an Insight mutates a Board. If the user did not name a target Board,
list the Boards and ask which one to install into.
