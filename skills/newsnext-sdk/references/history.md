# History

| Question                                                    | Read                                | Time bounds                              |
| ----------------------------------------------------------- | ----------------------------------- | ---------------------------------------- |
| Latest retained articles or keyword matches                 | `history.latest` / `history.search` | Item `publishedAt`                       |
| What was collected during a period, including undated items | `history.collected`                 | Observation `observedAt`                 |
| What entered, left, moved or changed within a period        | `history.changes`                   | First and last observation in the window |
| One recorded list or changes between two lists              | `history.get` / `history.compare`   | Exact observation times                  |

Use the requested date/timezone and RFC 3339 endpoints with explicit offsets,
accounting for DST at each bound. Examples use today in the Server's timezone.
Collection time, first appearance and publication time are separate facts.

## Search retained items

```js
const to = new Date()
const from = new Date(to)
from.setHours(0, 0, 0, 0)
return await client.history.search({
  keyword: "AI agent",
  searchIn: "fullText",
  boardIds: ["saved-board-id"],
  from,
  to,
  limit: 50,
})
```

Use `latest()` without a keyword or pass a title keyword to `latest(query)`.
`search(query)` requires a non-empty keyword and supports
`searchIn: "title" | "fullText"`. Full-text mode searches
all textual values, including summary and body fields.

`boardIds` selects the Boards' current Now Layer LiveCards. `cardIds`
narrows the selection to specific cards. With both filters, cards must match both. An empty ID array returns no items. Omit both to search every configured
LiveCard. Bounds filter publication time and exclude undated items. Results
default to newest first and item identity deduplication (explicit ID within a Feed stream, otherwise URL), using each item's latest retained
value even if absent from the newest observation.

The page is `{ items, hasMore, nextCursor? }`. Items contain
`{ cardId, feedId, metadata, value }`. While `hasMore`, pass `nextCursor` back
unchanged as `cursor` with the same filters, bounds and sort order. Start a
fresh query to include newly indexed items. Existing articles can still be
edited or removed between pages. Undated articles come last. For equal
publication times the most recently indexed item comes first.

## Collected observations

`history.collected({ from, to, boardIds?, cardIds?, limit?, cursor? })` returns
`{ observations, hasMore, nextCursor? }`. The inclusive window uses collection
time. It includes repeated appearances, older articles and items without
`publishedAt`. Each observation contains `datasetId`, `feedId`, `feedVersion`,
matching `cardIds`, `observedAt`, `kind`, optional `metadata` and `items`.
Each item has `{ identity: { sourceId, id?, url }, position, value }`.
`value.title` holds ordered string and entity segments. Join the strings
and entity names for display. `value.stats` is present when collected.

Both `collected` and `changes` use the intersection of Board and LiveCard
filters. Omit both for all placed cards. An empty ID array selects none.
Cards sharing a dataset produce one record per observation or comparison.
Items visible on any selected card are included. The newest records come
first. Each page holds up to `limit` records (default 10, maximum 50).
Keep the bounds fixed and follow `nextCursor` until `hasMore` is false.

For an hourly digest, count distinct URLs across all pages. The first
appearance of a URL in the results gives its most recent collected value.

```js
const to = Date.now()
const from = to - 3_600_000
const byUrl = new Map()
let cursor
do {
  const page = await client.history.collected({ from, to, cursor })
  for (const { items, observedAt } of page.observations) {
    for (const { identity, value } of items) {
      if (!byUrl.has(identity.url)) byUrl.set(identity.url, { observedAt, value })
    }
  }
  cursor = page.nextCursor
} while (cursor)
return { from, to, uniqueUrls: byUrl.size, sample: [...byUrl.values()].slice(0, 10) }
```

## Changes within a period

`history.changes` accepts the same inputs. Each entry in `changes` compares
the first and last observations within the window for one dataset. A dataset
with fewer than two observations is skipped. A card can span several Feed
versions, each compared separately. Each comparison carries the same dataset
and card IDs as `collected` and the actual `beforeObservedAt` and `afterObservedAt`.

```js
const to = Date.now()
const { changes, nextCursor } = await client.history.changes({ from: to - 3_600_000, to })
return {
  results: changes.map(({ feedId, added, missing, moved, updated }) => ({
    feedId, added: added.length, missing: missing.length, updated: updated.length,
    rising: moved.filter(move => move.afterPosition < move.beforePosition),
  })),
  nextCursor,
}
```

`added` means present only at the later endpoint. It does not establish a
publication date or a first-ever appearance. Use `collected` for transient
appearances or intermediate changes. Comparisons match the first visible
occurrence by stable ID within a stream, falling back to the exact URL.
Positions are one-based and can have gaps after filtering. Only ranking
observations report moves. Report actual sample times and gaps when
describing ranking duration.

## Dataset selection

Use `history.datasets({ cardIds, from, to })` for dataset metadata or to
select streams by `historyScopeId`, `sourceId`, `feedId` or `feedVersion`.
Omitting `cardIds` here includes datasets without current placements.
`lastObservedAt` and `observationCount` cover the whole dataset.
`datasets` reads all pages. For `limit` or `cursor` use `datasetPage`.
To stream a single dataset in ascending order, use
`for await (const observation of client.history.export({ datasetId, from, to }))`.
For a limited sample of full observations, page through `observations` and
call `get` for the timestamps you need.

## Exact reads and completeness

`observations({ datasetId, from?, to?, cursor?, limit? })` returns observation
metadata with completeness diagnostics. `get({ datasetId, observedAt })` returns
`{ completeness, dataset?, observation? }`; read items from `observation.items`.
`compare({ datasetId, before, after })` returns `{ completeness, dataset?, diff? }`
with additions, missing items, edits, and movements.

Check `completeness.complete` before using exact reads or comparisons.
`export` throws on incomplete or missing data; records yielded before an error
are partial. Finish every selected export before claiming complete coverage.

Time inputs accept nonnegative safe Unix milliseconds, Date objects, or RFC 3339
with an explicit timezone. A bare `YYYY-MM-DD` means midnight UTC. Both bounds
are inclusive. Search and dataset metadata pages accept limits of 1–250. Without an upper bound, export fixes it to
the dataset's latest timestamp on the first page. Discovery and exports are live
reads, so late or backfilled observations can change earlier intervals.
