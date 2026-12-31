---
name: newsnext-sdk
description: Query NewsNext history, manage Boards and LiveCards, and develop Sources, Widgets and Plugins through the CLI and SDK.
---

# NewsNext SDK

Run trusted JavaScript with `newsnext eval`. The injected `client` can read and
change NewsNext data and run Feeds, Widgets and Plugin Actions. Eval has no
`ctx`, global `fetch` or filesystem access. Read files outside eval and pass
their content as data.

For recent news, start with `client.history.latest()`. For all items in a
[collection window](references/history.md#collected-observations), including
undated articles, use `client.history.collected({ from, to, boardIds })`.
For additions, edits and ranking moves, use `client.history.changes`.
For a specific LiveCard
or LiveWidget, use `readSnapshot` to read saved data or `load` to refresh it.
To [load data without adding anything to a Board](references/sdk.md#loading-data),
pass the definition ID and inputs to `client.feed.load` or `client.widget.load`.
To test a loader with request diagnostics, use [`client.feed.debug`](references/source-authoring.md#debug-a-source)
or [`client.widget.debug`](references/widget-authoring.md#debug-a-widget). Both accept installed IDs and absolute draft paths.

```sh
newsnext eval 'return await client.help()'
newsnext eval 'return await client.help({ path: "liveCard" })'
newsnext eval 'return await client.help({ path: "liveCard.load" })'
newsnext eval 'return await client.history.latest({ limit: 10 })'
```

Pass inputs as one object. Omit it for calls without inputs. Only `signal`
and `timeoutMs` go in the optional second object, as in
`client.liveCard.load({ cardId }, { timeoutMs: 30000 })`.

Use the returned entity’s `id` in named inputs such as `boardId`, `cardId` or
`liveWidgetId`. Creation and configuration return the entity directly.

Call known methods directly. For an unfamiliar task, discover the relevant
module and look up the exact method. Read `signature` for inputs, `returns`
for result fields and `errors` for relevant recovery steps. Check `kind` and
resolve IDs before running `example`. Add `schema: true` for full schemas.

Use `newsnext <command> --help` for options and `newsnext status` / `newsnext doctor`
for connections. Read local `paths` from `newsnext status --json` or `client.status()`.
Logs use `newsnext log --limit 20`; add `--follow` for continuous output.

## Read by task

Read only the relevant reference or section. Links are relative to this file;
search schemas for the needed field.

| Task                                              | Reference                                                                                   |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Board, LiveCard, or LiveWidget operations         | [Methods and discovery](references/sdk.md#methods)                                          |
| History search, daily digests, or ranking changes | [History](references/history.md)                                                            |
| SDK execution, caching, or OPML import            | [SDK](references/sdk.md)                                                                    |
| Discover a Feed from a website or author a Source | [Feed workflow](references/source-authoring.md)                                             |
| Inspect a Source or test website requests         | [Source debugging](references/source-authoring.md#debug-a-source)                           |
| Create, validate, preview or install a Widget     | [Widget workflow](references/widget-authoring.md)                                           |
| Add an interactive Widget Action                  | [LiveWidget state and Actions](references/widget-authoring.md#livewidget-state-and-actions) |
| Register an Action for use across Widgets         | [Plugin workflow](references/plugins.md)                                                    |

## Mutations

When a user identifies a Board or LiveCard by name, resolve it to a unique ID
before mutating it. Update only the requested fields and verify the affected
entity returned by the Action.

Installing a Widget mutates a Board. If the user did not name a target Board,
list the Boards and ask which one to install into.
