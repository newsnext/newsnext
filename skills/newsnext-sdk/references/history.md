# History

| Question                                                    | Read                                  | Time bounds              |
| ----------------------------------------------------------- | ------------------------------------- | ------------------------ |
| Latest retained articles or keyword matches                 | `history.latest` / `history.search`   | Item `publishedAt`       |
| What was collected during a period, including undated items | `history.datasets` + `history.export` | Observation `observedAt` |
| One recorded list or changes between two lists              | `history.get` / `history.compare`     | Exact observation times  |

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

`latest(query)` accepts an optional title keyword; `search(query)` requires a
keyword and supports `searchIn: "title" | "fullText"`. Full-text mode searches
all textual values, including summary and body fields.

`boardIds` selects the Boards' current Now Layer LiveCards. `cardIds`
narrows the selection to specific cards. With both filters, cards must match both. An empty ID array returns no items. Omit both to search every configured
LiveCard. Bounds filter publication time and exclude undated items. Results
default to newest first and item identity deduplication (explicit ID within a Feed stream, otherwise URL), using each item's latest retained
value even if absent from the newest observation.

The page is `{ items, hasMore, nextCursor? }`. Items contain
`{ cardId, feedId, metadata, value }`. While `hasMore`, pass `nextCursor` back
as `cursor`; a first page is not a complete count.

## Export collected observations

Use `client.history.datasets({ cardIds, from, to })` to find datasets with
at least one observation in the inclusive collection window. Pass the same
bounds to `history.export`. With `cardIds`, each dataset includes the matching
`cardIds`. Multiple cards can share a dataset and one card can span Feed versions.
An empty `cardIds` array matches no datasets. Omit it to include all datasets.
Other filters are `historyScopeId`, `sourceId`, fully qualified `feedId`, and
`feedVersion`. The returned `lastObservedAt` and `observationCount` cover the
whole dataset.
`datasetPage(query)` provides explicit pagination when needed.

For today's digest, compute totals over complete exports, then choose a sample
by publication time, with undated items last and collection time breaking ties:

```js
const to = new Date()
const from = new Date(to)
from.setHours(0, 0, 0, 0)
const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
const datasets = await client.history.datasets({ from, to })
const byUrl = new Map()
for (const dataset of datasets) {
  for await (const observation of client.history.export({ datasetId: dataset.id, from, to })) {
    for (const item of observation.items) {
      const previous = byUrl.get(item.identity.url)
      if (!previous || observation.observedAt >= previous.observedAt) {
        byUrl.set(item.identity.url, { observedAt: observation.observedAt, value: item.value })
      }
    }
  }
}
const publicationTime = item => typeof item.value.publishedAt === "number" ? item.value.publishedAt : 0
const items = [...byUrl.values()]
  .sort((before, after) => publicationTime(after) - publicationTime(before) || after.observedAt - before.observedAt)
  .map(({ value, observedAt }) => ({
    title: value.title.map(part => typeof part === "string" ? part : part.name).join(" "),
    url: value.url,
    publishedAt: value.publishedAt ?? null,
    observedAt,
  }))
return { timeZone, from: from.toISOString(), to: to.toISOString(), datasetCount: datasets.length, uniqueUrls: items.length, sample: items.slice(0, 50) }
```

Replace the example endpoints for another date/timezone and return that timezone
with the result.

Narrow discovery to the requested Feed, parameters, or history scope when the
user names one. Preserve separate datasets across Feed versions. Export yields
complete observations in ascending order; items have
`{ identity: { sourceId, id?, url }, position, value }`. Titles are ordered
`(string | FeedEntity)[]` segments, not strings. Each `value` is a NewsItem, including
`stats` when available. `position` is one-based within this observation.
It represents rank only for `kind === "ranking"`. Filtering preserves gaps.
Comparisons use the first visible occurrence of each identity. Ranking durations describe observed sample spans;
disclose collection gaps and interval boundaries when reporting occupancy.

Repeated appearances are not distinct topics. Counts above are distinct URLs;
normalize tracking parameters or fragments, or group related stories, only when
the requested analysis calls for that distinction. Limit returned fields/items
for a digest while computing totals over the complete export.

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
are inclusive; page limits are 1–250. Without an upper bound, export fixes it to
the dataset's latest timestamp on the first page. Discovery and exports are live
reads, so late or backfilled observations can change earlier intervals.
