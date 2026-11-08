# Source and Feed authoring guide

A Feed collects one explicitly chosen stream. The contract describes the
platform, the collection being followed, and its items. The Solid presentation layer decides where
those facts appear; authors do not configure title/icon/annotation associations.

## Source and Feed

Sources live in the daemon configuration's `sources/` directory, never in an
app workspace package. Use JSON for declarative loaders, JavaScript for custom
requests/loaders or shared helpers. One Source uses one format. A Feed ID
is `<source>:<feed>`.

```js
export default {
  title: "Example",
  color: "blue",
  defaults: { baseUrl: "https://example.com/" },
  feeds: {
    latest: {
      metadata: { title: "Latest" },
      loader: {
        type: "json",
        url: "/articles",
        items: "data.items",
        metadata: {
          id: "feed.id",
          title: "feed.name",
          icon: "feed.image",
          url: "feed.url",
        },
        fields: { title: "title", url: "url" },
      },
    },
  },
}
```

Source `title/icon/color/category` describe the platform. `metadata`
describes the actual account, playlist, repository, topic or feed. It owns
`id/icon/url`, an ordered `title` array, optional `description`, supplementary
`info`, and `type: "list" | "ranking"`. Titles contain plain text and entities
`{ id?, name, icon?, url? }`. A variant such as "Issues" or "Latest" is another
text segment. A text-only segment is a string, such as `"Hottest"`; use an entity
object when it carries identity, a link or an image. A single text title may be
written as `title: "Hottest"`; Source resolution and collection normalize it to
`["Hottest"]`. Descriptors and collected data always contain title arrays. There are no separate metadata
name or label fields. Keep the collection URL, ID and icon in metadata once;
do not repeat them in a title entity that represents that same collection.
Keep a base title and filter labels as separate segments, for example
`["排行榜", label === "全部" ? "" : label]`. Empty segments are omitted by
normalization; do not join a label into the base title or wrap a single label
in an array just to call `filter().join()`.

Feed `metadata` is the shared collection default. String leaves may interpolate
`scope.params` and `source.vars`; fixed values must hold for every parameter value.
Title segments and canonical URLs derived only from parameters belong here once.
Radar supplies page facts and the loader supplies response facts as information
becomes available. Neither needs to repeat the shared defaults.
Missing fields retain earlier defaults. A supplied title replaces the complete
array, so include its variant segments when a loader or Radar replaces a name.
A failed request retains the last
successful result. Never infer collection ownership from the first item or a
repost author. Use an upstream collection response, explicitly matched account
information, or known parameters. Do not make an extra request just for a name.

For example, repository identity and the feed variant can be shared:

```js
metadata: {
  title: ["{{ scope.params.owner }}/{{ scope.params.repo }}", "Issues"],
  url: "/{{ scope.params.owner | url_path }}/{{ scope.params.repo | url_path }}/issues",
},
```

Shared metadata cannot read page, response, item or request scopes. Radar patches
contain only discovered page facts; shared defaults are never copied into
`initialMetadata`. Feed descriptors retain the metadata definition, while loaded
Feed snapshots contain resolved defaults for their actual parameters. Values
returned by Radar, loaders or users are literal facts and are never interpolated.

## Item information

Every normalized item has a non-empty `title` array and `url`. `publishedAt` uses milliseconds;
`stats`, exceptional `mark`, and `content` keep their domain-specific fields.
Supplementary `info` keys belong to the Feed, with entry order determining
presentation priority. No relationship name has special rendering behavior.

```js
return {
  metadata: {
    id: `netease:playlist:${playlist.id}`,
    title: playlist.name,
    icon: playlist.cover,
    url: playlist.url,
  },
  items: songs.map(song => ({
    title: [song.name],
    url: song.url,
    info: {
      artists: song.artists.map(artist => ({
        id: `netease:artist:${artist.id}`,
        name: artist.name,
        url: artist.url,
      })),
      album: {
        id: `netease:album:${song.album.id}`,
        name: song.album.name,
        icon: song.album.cover,
        url: song.album.url,
      },
      duration: "03:42",
      price: { value: song.price, text: `${song.price} USD` },
      internalRank: { value: song.rank, hidden: true },
    },
  })),
}
```

Information entries have four forms:

- Plain string, finite number or boolean. `0` and `false` remain valid.
- Entity `{ id?, name, icon?, url? }`. Names are required; optional upstream
  entities without a name are omitted. IDs should include platform and entity
  namespace, such as `netease:album:123`, so distinct entity kinds cannot collide.
- Entity array. Keep multiple artists/authors separate rather than joining names.
- Formatted scalar `{ value, text?, hidden? }`. Omitted text uses `String(value)`;
  empty text suppresses its label; hidden values remain available for analysis.

Entities carry identity images. Independent item covers belong to
`content.thumbnail`; body pictures belong to `content.pictures`. Do not write an
album image again as a body picture merely to make it visible in a compact row.

## Declarative extraction

JSON strings remain JMESPath expressions; HTML strings remain CSS selectors.
Objects use the existing `select`, `attr`, traversal, `transform` and `template`
syntax. Collection fields and entity properties use those same extraction leaves.
Use a template only for composition or a literal, not to read a selected field.

For several related entities, project each upstream member with `items/fields`:

```json
{
  "fields": {
    "title": "name",
    "url": "url",
    "info": {
      "artists": {
        "items": "artists",
        "fields": {
          "id": { "select": "id", "template": "example:artist:{{ scope.value }}" },
          "name": "name",
          "url": "url"
        }
      },
      "available": "available"
    }
  }
}
```

For HTML the same `items` selects entity elements relative to the item; its
`fields` run relative to each selected element. Empty selector `""` addresses
that element itself. Entity projection is bounded to 200 entries per group.
For JSON, a normal JMESPath leaf can also return a complete entity or entity array.

Request, params, secrets, capabilities and Radar matching syntax are unchanged.
Templates support path/literal interpolation, `??`/`||` fallback and a trailing
`url_path`/`url_query` encoder. Tags are rejected. Use `loader.query` for query
parameters, `transform` for conversions, and JavaScript for conditional logic.
Numeric formatting can use `number_format`, including percent formatting.
Opaque numeric identifiers should be text parameters with string defaults.

## Presentation and persistence

The view reserves its header, then allocates remaining entities and values to
images and annotation. Card headers describe the collection; detail headers
may use the first related entity in Feed order. Detail allocation is independent
of the enclosing card. Repeated entities use explicit ID, or URL when no ID is
available. Names and image URLs never establish entity equality. Without a
reliable identity, keep the information rather than guessing.

An entity image replaces only its own annotation label after successful loading.
Failed/loading images retain readable text. Identical pictures occupy one slot,
but a shared picture never suppresses another entity's name. Scalar values are
not consumed by entity images. The collected information is never edited by the
presentation resolver.

User `patch.metadata` contains opaque title/image/description/link/type overrides.
It does not change collection identity. `initialMetadata` stores the initial
collection discovered by Radar; loaders update automatic collection information.
Resetting personal overrides restores automatic values. These persisted LiveCard
field names are separate from the Feed authoring contract.

Persistence uses the current contract directly.

## Execution and verification

- Source defaults deep-fill objects; Feed arrays replace default arrays, and
  explicit `null` values in `vars` replace inherited values. A Feed loader with
  the same type (or an omitted type) inherits missing loader fields. Explicitly
  switching from a declared default loader type replaces the entire loader,
  including its URL, fields and request options. Untyped loader defaults remain
  shared. The resolved loader must have its complete required configuration.
- JSON fields accept JMESPath extraction options; HTML fields accept CSS extraction
  and traversal options. Options from another loader kind and unknown
  `stats`/`mark`/`content`, secret or request-rule keys are rejected. JSON/HTML
  loaders require `fields.title` and `fields.url` after defaults are merged;
  `request` and `fetchOptions` are mutually exclusive.
- `baseUrl` is an absolute HTTP(S) URL without credentials. It resolves request,
  entity and content URLs; HTML links resolve during Markdown conversion.
- Custom loaders return `{ metadata?, items }`; results retain at most 50 items.
  Empty results are errors. Item order is preserved unless `sortByTimestamp` is set.
- Declare every possible network hostname. Feed requests use the browser selected
  in Settings; Radar page inspection stays in its issuing extension. Native fetch
  is an explicit local callback choice. Both fetch implementations share the
  Feed's network capabilities and the daemon's SDK/Source hostname queue: one
  active request and one start per rolling 500 ms window by default. Different
  hostnames proceed independently; `context.fetch` adds no separate queue.
- `client.browser.readPage({ url, selectors })` reads rendered DOM from exactly one
  already open tab in the selected browser. Each selector accepts `select`, optional
  `attr`, `content: "text" | "html"`, and `all`; the result has `values`, `url`, `title`
  and `truncated`. It never opens or navigates pages. Feed calls check the declared
  hostname and share the execution's selected-browser lease. Use this only when HTTP
  extraction is insufficient; do not make ordinary collection open login tabs.
- `client.run({ feedId, debug: true })` returns bounded request diagnostics in `fetches`.
  Entries include browser identity, stage, queue/header/total durations, status and
  consumed bytes. Failed runs expose the same entries as `error.diagnostics`.
  Query values, credentials and bodies are excluded; response headers use an allowlist.
- Bump `version` when behavior or collected shape changes.
- Validate from the app with `bun run sources:validate <source-directory>` and
  run representative Feeds through `bun run cli eval`. Verify full results,
  Radar creation, persistence and reset behavior, not only schema acceptance.

Authoritative types: `packages/sdk/src/source/definition.ts`,
`packages/sdk/src/models/source.ts`, `packages/sdk/src/models/feed.ts`, `packages/sdk/src/models/items.ts`.
Execution boundaries are documented in [Application architecture](APPLICATION_ARCHITECTURE.md#feed-execution).

Schema definitions are organized under `packages/sdk/src/schemas/` by Source,
loaders, fields, metadata, Radar and request rules. Generated authoring schemas
start at `skills/newsnext-sdk/references/schemas/source.json` and reference modules
in its `source/` directory, plus the shared `params.json`. Keep those files together.
SDK schema exports remain self-contained for synchronous validation.
`definitions.ts` also registers the schemas used for runtime checks. Run
`bun run schemas:generate` after changing a definition or that registry; the same
command updates the authoring JSON schemas, compiled checks and their lookup.
SDK builds and `bun run verify` reject outdated generated files.
