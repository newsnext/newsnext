# Feed discovery and authoring

A Source defines one or more Feeds. Use `paths.sources` from `client.status()`;
Source paths below are relative to that configuration directory.

## Discover the stream

Identify the requested collection: latest articles, rankings, a topic, an account,
a playlist, or followed content. Preserve explicit user choices; personalized
recommendations are a separate stream.

For a website URL, use the available browser-control skill to inspect the page
and signed-in state when relevant. Discover endpoints from the page. Inspect:

1. Stream variants, filters, pagination, canonical URLs, item fields, and login requirements.
2. RSS/Atom/JSON Feed links, including `link[rel~="alternate"]` metadata.
3. Fetch/XHR traffic while changing relevant page state: stable URLs, methods, minimal headers/bodies, and response shapes.
4. Server-rendered HTML and stable semantic selectors when no suitable feed or public API exists.

If browser access is unavailable, report unverified page/login behavior.
A plain HTTP response does not verify a private endpoint or client-rendered UI.

## Choose a transport

Use the first option that faithfully represents the stream:

| Priority | Transport             | Conditions                                                             |
| -------- | --------------------- | ---------------------------------------------------------------------- |
| 1        | RSS, Atom, JSON Feed  | Useful titles/URLs and timely updates; reuse `rss:feed` when available |
| 2        | Public structured API | Stable endpoint without private account state or transient headers     |
| 3        | HTML                  | Item data exists in the fetched document; use semantic CSS selectors   |
| 4        | Private API           | Required login state or no adequate earlier option                     |

Explain why higher-priority options are insufficient. A JSON element embedded
in HTML can use `embeddedJson: { select: "script#__NEXT_DATA__" }` with normal
[JSON selectors](#json-selectors). For client-rendered items, use an HTML loader
with `extension.render` and a matching `waitFor` selector.
For private APIs, use browser sessions, declared secrets and narrow network rules.
Keep cookies, access tokens, signatures and transient build values outside the manifest.

### RSS subscriptions

Use the built-in `rss:feed` for RSS, Atom and JSON Feed subscriptions, including
[OPML imports](sdk.md#opml-import). It needs no Source file. To open the desktop
preview, pass the entire encoded URL to `newsnext://rss?add_feed=<encoded-feed-url>`.

For sites requiring browser access, place an optional `rss.json` beside `sources/`
and restart the daemon. Its only key is `network`. The first matching GET rule
selects the transport per URL. Unmatched URLs use native HTTP. Restrict
credentialed rules to the exact HTTPS host and the narrowest applicable path.

### Choose a loader

1. Prefer JSON, HTML or RSS with `url` or `exec`.
2. For signing, session retries or extracting a payload from a script, return
   a `Response` from `request(params, ctx)` and reuse the same parsers.
3. Use `custom` with `load(params, ctx)` to build the final result when merging
   streams, resolving dynamic metadata or handling complex item logic.

### Local commands

For JSON, HTML or RSS, set `loader.exec` to an argument array such as
`["gh", "search", "prs", "--json", "title,url"]`. Keep the program name literal.
Each remaining string stays one argument after `feed.params` interpolation.
The parser reads stdout after a zero exit code. Omit all HTTP options.

Declare matching `exec` rules on the Feed, snippet or Widget. For example,
`"exec": [{ "command": "gh", "args": ["api", "notifications"] }]` permits
`await ctx.exec("gh", ["api", "notifications"])` in a callback. Check `exitCode`
before reading `stdout` or `stderr`. Arguments match exactly. Use `args: []` for
no arguments. Omitting `args` permits any invocation. Without a rule, the daemon rejects the call.

Use the same bare name (for example, `gh`) on every platform. The daemon searches
absolute directories and passes the same `PATH` to the tool. It runs the tool
directly without shell expansion. Windows uses the server's inherited `PATH`,
looks for `gh.exe` and skips batch files and PowerShell scripts.

On macOS and Linux the first lookup launches the user's `$SHELL` as an
interactive login shell. This runs the user's startup files. The daemon takes
only `PATH` from the shell and falls back to its inherited `PATH` if the probe
fails or exceeds two seconds. Restart the server to pick up path changes.

Run `newsnext doctor` with the server running to check which tools it can find
and which Feeds and Widgets declare them. The check shares the cached
`PATH` and may trigger the initial shell lookup. It does not invoke the declared
tools, check authentication or print arguments. In `--json` output, a missing
tool has `code: "EXEC_NOT_FOUND"`.

A failed launch raises `EXEC_FAILED`. A nonzero exit also raises `EXEC_FAILED`
in `loader.exec`. In scripts, `ctx.exec` returns the exit code so you can handle
it yourself. A timeout raises `TIMEOUT`, cancellation raises `ABORTED` and
exceeding the call or output budget raises `EXEC_LIMIT`.

Only run trusted commands. They have the daemon user's privileges and can access
files and networks independently of network rules. Keep credentials out of arguments.
Each execution allows eight calls. Each call has 30 seconds including queue time and
4 MiB of combined output. Commands run without interactive input in a temporary directory.

### Network rules

Every HTTP request from a Feed loader requires a matching `network` rule.
Declare the allowlist on the Feed or inherit it from a snippet. Use `[]` for
a loader that makes no HTTP requests. `host` matches an exact HTTPS host by
default. `*.example.com` includes that domain and its subdomains. For an exact
host, add a non-default port or set `scheme: "http"` when needed. `methods`
defaults to `["GET"]`. Add `path` or `pathPrefix` to limit a route. The first
matching rule in the array wins.
`transport` defaults to `direct`.
`extension.fetch` runs in the extension background by default. Set `context` to
an HTTP(S) page URL to reuse a tab on that origin or open
the URL in the background. Tab requests follow the page's CORS and header
restrictions. Activating or pinning a temporary request tab keeps it open.
`extension.render` opens the request URL in a temporary background tab and
returns rendered HTML. For example, use
`{ "host": "example.com", "path": "/latest", "transport": "extension.render", "waitFor": "article a" }`.
The optional CSS selector waits for dynamic content after load. Use GET,
an exact HTTPS host and no custom headers, body, `credentials` or `context`.
The request deadline includes the wait. When the browser reports an HTTP
error status, rendering returns the error page without waiting for the selector.
A redirect or changed page URL rejects the snapshot. Rendering returns up to
16 MiB of HTML without the original headers. If the browser omits the status,
the snapshot uses 200. A retry opens a new tab and runs the page again, so
rendering defaults to a single attempt. Image proxy and built-in RSS rules
cannot use rendering.
For background and tab requests, enable site credentials only on an exact
HTTPS host with `credentials: "include"`. Feeds with browser `secrets` use an
extension transport for every request.

Put query values, request headers, bodies and signatures in the loader
definition or callback.

### Image proxy

The daemon loads public images directly by default. Add `imageProxy` only for
images that need extra headers or browser transport. The proxy sends GET using
the first matching host and path rule. Credentialed requests bypass reusable caches.

## Source files

Discover existing Feeds with `client.feed.list()`. Inspect request rules and
parameter schemas with `client.feed.get({ feedId })`. Each Feed needs a unique
local `id` without colons or whitespace. Its full ID is `<source-id>:<feed-id>`.

Use `<source-id>/source.json` for the static definition. Pure declarative Sources
may use the standalone `<source-id>.json` shorthand. Use only one form per ID.
The daemon skips conflicting definitions until the duplicate is removed. Keep optional `.js` or
`.ts` modules beside the manifest. Use ESM with explicit file extensions
for relative imports. Follow the [script import rules](sdk.md#script-imports)
for both `load` and `request`. A custom loader references a named export:

```json
{ "type": "custom", "load": "./loaders.js#loadLatest" }
```

```js
export async function loadLatest(params, ctx) {
  const response = await ctx.fetch("https://example.com/items").json()
  return { items: response.items }
}
```

Declare the origins used by the loader in the manifest. For JSON, HTML or RSS
with a custom request, use the same reference shape in `loader.request`.
The callback shares the `load` context and builds its own URL and options.
Only the built-in `url` input accepts `query` and `fetchOptions` and exposes
`request.url` to templates. `fetchOptions` accepts `method`, string-valued `headers`,
`timeout` (1–60,000 ms per attempt, default 10,000), `retry` (0–63 additional
attempts) and either a string `body` or a `json` value. Use `request` for other
options. The callback returns a `Response`. HTTP and callback bodies are limited
to 16 MiB. GET and HEAD cannot send a body. Only GET retries transient failures.
The [retry policy](sdk.md#http-requests) defaults to one retry for `direct` and
`extension.fetch` (including tabs) and 0 for `extension.render`.
`query` replaces existing keys, removes null or empty values and appends new keys
in declaration order. Allow at most 10,000 keys and 100,000 bytes each for
rendered parameters and the encoded query.

References also work in snippets. Paths must start with
`./`, stay inside the Source directory (including symlinks), and name a real module.
Validation checks definitions and file existence without evaluating author code;
named exports are checked when called. A module may export multiple callbacks.

## Custom loader processing

Custom loaders use ordinary JavaScript for requests, field mapping, filtering,
sorting and metadata. Use [`ctx.fetch`](sdk.md#http-requests) for retries,
timeouts, network policy and cancellation. Parse JSON with `response.json()` and HTML
with `parseHtml(html)`. The SDK does not expose declarative loaders as callable
helpers.

Import `parseHtml`, `htmlToMarkdown`, `parseRss` and the [callback helpers](#callback-helpers) from
`@newsnext/sdk/source` for reusable processing. These functions process supplied
data without network requests, field configuration or template interpolation.
`parseRss(stringOrUint8Array)` accepts RSS, Atom and JSON Feed, returns
`{ items, metadata? }` in source order with URLs and HTML bodies intact, and
throws on invalid input. An invalid publication date keeps the item and falls back to
its update time. If both are missing or invalid, `publishedAt` is omitted.
Custom loader output converts `content.html` to Markdown at the
Source boundary. Use `htmlToMarkdown(html, baseUrl)` to convert earlier or supply
an explicit base for links and images. These functions also work in `eval`; no
Feed context is required. Parser limits and execution cancellation still apply.

Map structured API fields directly. Apply text cleanup only when the source
needs it. For example, use `.trim()` to check whether a comment has any text,
and `stripHtml` when a field contains markup. Preserve line breaks, indentation
and intentional spaces in user posts. Reserve `normalize_whitespace` and
`normalizeWhitespace` for single-line fields with unwanted spacing, such as
a repository name split across indented HTML nodes.

Keep the full title. Cards limit the visible lines. For a post with only one
piece of text, return it once as `title`. Use `content` for additional text,
quotes, rich content or pictures. When using a body as the fallback title,
omit the repeated body in the loader.

```js
export async function loadLatest(params, ctx) {
  const marketType = { cn: 12, hk: 13, us: 11 }[params.market]
  const response = await ctx.fetch(ctx.resolveUrl("/stocks"), {
    searchParams: { type: marketType },
  }).json()
  return {
    items: response.data.items.map(({ name, url, description }) => ({
      title: name || description,
      url: ctx.resolveUrl(url),
      content: name && description && description !== name ? { text: description } : undefined,
    })),
  }
}
```

Custom return values are literal and receive final output validation without URL
rewriting. Use `ctx.resolveUrl(value)` for root-relative requests and results;
use `new URL(value, baseUrl).href` for page-relative links or a different origin.
The resolver does not interpolate text.

### Callback helpers

Import these helpers from `@newsnext/sdk/source` as needed.

- `stripHtml(value)` removes markup and preserves whitespace and literal
  entities. Use `parseHtml(html).text()` for decoded DOM text.
- `normalizeWhitespace(value)` trims both ends and collapses each run of
  whitespace to one space. It preserves markup.
- `parseCompactNumber(value)` accepts a finite number or a count such as
  `"1.2万"` or `"3.5K"`. Invalid counts return `undefined`.
- `parseDate(value, { format, timezone }?)` returns Unix milliseconds for
  `publishedAt` or `undefined` for invalid dates. It follows the
  [date transform rules](#transforms-and-templates). For a known finite Unix
  timestamp in seconds, use `seconds * 1000`.
- `parseRelativeDate(text, timezone = "UTC", referenceDate?)` returns Unix
  milliseconds for `publishedAt` or `undefined` for an invalid label or reference
  date. It defaults to the current time. Pass the same `Date` for all labels
  in a response. Both date helpers throw a `RangeError` for an invalid timezone.
- `hash(text, algorithm)` returns a hex digest. Supported algorithms are
  `MD5`, `SHA-1`, `SHA-256`, `SHA-384` and `SHA-512`.
- `nanoid(size = 21, alphabet?)` generates a URL-safe ID by default. Use an
  integer size from 0 to 256 and an optional alphabet of 2–256 unique characters.
- `uuid()` generates a UUID v4 for sites that require one.
- Use `FeedLoginRequiredError` to signal that the site requires sign-in.

## Snippets and schemas

Merge `snippets._` first, then the Feed's `use` list in order, then the Feed.
Objects merge recursively, including loaders. Arrays and other values replace
earlier values. Snippets cannot declare `id`, `use` or `omit`. Unknown names fail
validation. Keep network and cookie permissions narrow when sharing snippets.

Use `omit: ["loader.fields.publishedAt"]` to remove a field after all merges.
Paths traverse object keys only. Missing paths are ignored. Name the entire
array to remove it. Omission affects only that Feed and leaves empty parents
intact. The runtime configuration excludes `snippets`, `use` and `omit`.

```json
{
  "title": "Example",
  "color": "blue",
  "baseUrl": "https://example.com/",
  "snippets": {
    "_": { "network": [{ "host": "example.com" }] },
    "json": { "loader": { "type": "json", "fields": { "title": "title", "url": "url" } } }
  },
  "feeds": [
    { "id": "hot", "use": ["json"], "loader": { "url": "/hot" } },
    { "id": "latest", "use": ["json"], "loader": { "url": "/latest" } }
  ]
}
```

Start from one matching example:

- [RSS](examples/rss-source/example.json)
- [JSON API](examples/json-source/example.json): numeric parameter, root array, structured query
- [HTML](examples/html-source/example.json): CSS selectors and ranking metadata
- [Custom callback](examples/custom-source/source.json): static manifest and named module export

The Source schema checks identity and authoring directives. The Feed schema
validates each expanded configuration after omissions. Complete all parameter
definitions and choose one of `url`, `exec` and `request` for structured loaders.
JSON and HTML Feeds require `fields.title` and `fields.url`. Unknown keys in
stats, mark, content, secrets and request rules fail validation.

Read only the relevant generated schema; keep its directory intact for `$ref`:

| Need                                | Schema                                       |
| ----------------------------------- | -------------------------------------------- |
| Source root and snippets            | [Source](schemas/source.json)                |
| Feed options and network rules      | [Feed](schemas/feed.json)                    |
| Loader and request options          | [Loaders](schemas/source/loaders.json)       |
| Extraction                          | [Fields](schemas/source/fields.json)         |
| Collection identity and annotations | [Metadata](schemas/source/metadata.json)     |
| Page discovery                      | [Radar](schemas/source/radar.json)           |
| Value conversion                    | [Transforms](schemas/source/transforms.json) |
| User choices                        | [Parameters](schemas/params.json)            |

## Fields and metadata

- Source `title`, `icon`, `color`, and `category` describe the platform. Feed
  `metadata` describes the account, playlist, repository, topic, or collection.
  Source `baseUrl` completes only root-relative URLs after their final templates
  and extraction. Use `absolute_url` for page-relative links. In custom loaders
  call `ctx.resolveUrl` explicitly.
- Use a static Feed `name` for search and as the default card title. Omit
  `metadata.title` for fixed titles. Put readable parameter-derived titles and
  URLs in Feed metadata using `feed.params` or `feed.paramLabels`.
- Return dynamic titles from the regular loader response using explicit
  collection facts or a matched account. Avoid guessing from the first author
  or fetching another page just for a title.
- Use Radar for Feed matching and parameter capture. Reserve Radar
  `patch.metadata` for facts already visible on the open page that the
  parameters and regular response cannot supply. Skip missing names and
  avoid copying the current page URL.
- Titles are ordered `(string | FeedEntity)[]` segments. Plain text is a string
  segment; entities use `{ id?, name, icon?, url? }`. A single string input
  normalizes to one segment. Keep base titles and variant labels separate;
  empty segments are omitted. Keep collection `id`, `url`, and `icon` in metadata
  once, using title entities for additional identities. Use `feedText(title)`
  for plain-text consumers.
- JSON/HTML `fields.title` may combine extraction leaves and entity groups, such
  as `[{ name: "package.name", url: "package.url" }, "headline"]`. Loader
  metadata uses the same extraction syntax. Missing loader titles retain the Feed defaults.
  A supplied title replaces all segments, including variant labels.
- `info` preserves Feed-defined key order and accepts scalars, entities, entity
  arrays, or `{ value, text?, hidden? }`. Preserve `0`, `false`, and separate
  artists/authors. Identity comes from a namespaced ID or URL, never names or
  shared pictures. For extracted entities use
  `{ items: <JSON or CSS selector>, fields: { id?, name, icon?, url? } }`,
  bounded to 200 entries. JSON leaves may return complete entities directly.
- Use a stable, opaque string `id` when an item's URL can change. Without it,
  identity uses the full URL including fragments. RSS GUIDs, Atom IDs and JSON
  Feed IDs are preserved. Historical observations retain the URL collected at the time.
- Every item needs a meaningful title and absolute stable URL. `publishedAt` is
  milliseconds. Keep stats/mark/content in their domain fields. Entity images
  stay with entities; covers use `content.thumbnail`, body media uses
  `content.pictures`.
- Model user choices as validated parameters. Share one Feed across variants
  with the same output shape. Radar suggestions must capture all meaningful
  URL and page state needed to create the configured Feed.
- Set Feed `metadata.type` to `timeline` for a stream of posts, `ranking` for
  meaningful ranks, or `list` for an ordered selection (the default). A date
  alone never changes the type. Return items in upstream order. NewsNext sorts
  timelines by `publishedAt` descending before applying the 50-item limit.
  Ties keep their order and undated entries come last. Timeline cards retain
  earlier posts. Lists and rankings replace the previous collection.
- A loader can override the Feed type per request. For example, return
  `{ items, metadata: { type: params.sort === "latest" ? "timeline" : "ranking" } }`
  when a parameter switches between recent posts and a leaderboard.
- Declare every network hostname and avoid metadata-only requests. Increase
  `version` when behavior or result shape must invalidate stored results.

Radar uses declarative `query`, `date-range` or `selected` rules. It fills
declared Feed parameters from same-name path captures. A path such
as `/:owner/:repo/issues` fills `owner` and `repo` directly. Use `patch.params`
for query values, renames, fallbacks and overrides.

Write `match.paths` as an array or as `{ include, exclude }`. Exclusions win.
Of the matching includes, the most specific pattern supplies the captures.
Patterns match the full path, ignore case in literals and allow one trailing
slash. Empty segments such as `/a//b` fail path matching. A rule that checks
only the query can still match. Use unique capture names matching
`[A-Za-z_][A-Za-z0-9_]*`. Captures preserve case and are URL-decoded after
splitting the path. A named wildcard preserves the trailing slash, so
`/:locale/*topic` captures `US/` as the topic in `/us/US/`.

| Pattern                          | Meaning                                                                              |
| -------------------------------- | ------------------------------------------------------------------------------------ |
| `/news`                          | Match only the news page.                                                            |
| `/users/:id`                     | Capture one nonempty segment.                                                        |
| `/trending/:language?`           | Match with or without the language segment.                                          |
| `/timeline/*/:feedId/**`         | Skip one segment, capture the Feed ID and allow any number of trailing segments.     |
| `/**/list-:listId/**`            | Capture the first list ID at any depth.                                              |
| `/:locale/*topic`                | Capture one or more remaining segments joined by `/`. A named wildcard must be last. |
| `/:id.html`                      | Capture the ID without the literal suffix.                                           |
| `/:name.:ext?`                   | Match a file name with or without an extension.                                      |
| `/:section-postdate-:page(\d+)?` | Match `/topic-daily-postdate` and `/topic-daily-postdate-12`.                        |

Use `:name(pattern)` to constrain a capture before URL decoding. The pattern
must match the entire nonempty value. Use ECMAScript character classes,
quantifiers and alternatives without nested groups or path separators.
Separate captures in one segment with literal text. The left capture takes
the longest value that lets the rest match. Append `?` to the final
parameter of a segment to make it optional. The preceding `/`, `-` or `.`
is omitted with it. The matcher tries the complete form first. An omitted
parameter does not create a capture. Brace groups are unsupported.

In JSON, escape backslashes. The following pattern captures `topic-daily`
and `12` from `/topic-daily-12` and keeps `nba-2k` intact for `/nba-2k`.
If the Feed declares only `section`, Radar omits `page` from the patch.

```json
{ "paths": ["/:section-:page(\\d+)?"] }
```

Radar `match.query` lists query keys whose values must be nonblank. Repeated keys
use their final value. This checks required values, without matching specific
values such as `ctype=21`.

## JSON selectors

Use the [GJSON syntax](https://github.com/tidwall/gjson/blob/v1.19.0/SYNTAX.md)
supported by ojson. Read `items` and `metadata` from the response
and `fields` from each item. Omit `items` for a root array.

```json
{
  "items": "data.posts.#(type=='news' && published==~true)#|@take:50",
  "fields": { "title": "headline || title", "url": "url" }
}
```

NewsNext accepts single quotes in filters and multipath aliases, compound filters
(`&&` before `||`), path fallback (`||`) and a final `|@take:N` (1–100,000).
Fallback skips missing, null, false and empty values but keeps `0`. The last alternative wins if all fail.

Keep selectors within 2,000 characters. Avoid `__proto__`, `constructor`, `prototype` and
patterns that match them. Name computed multipath fields and avoid overlapping raw paths.
Use only `@this`, `@flatten`, `@reverse`, `@keys`, `@values`, `@join` and `@fromstr` as native modifiers.
Use `transform` for conversions and `template` for text composition.

## HTML selectors

HTML fields use CSS, traversal and optional `attr`. In a nested `items/fields`
group, selectors run relative to each element and `""` selects the element itself.
`embeddedJson` reads strict JSON from the first match's text or decoded attribute.

`parseHtml` uses Cascadia. It supports leading `>`, `:has`, case-sensitive
`:contains`, `:matches`, `:is` and `:where`. Put positional selectors such as
`:first`, `:last`, `:eq(n)`, `:lt(n)`, `:gt(n)`, `:even` and `:odd` at the end.
Unsupported selectors throw. Modify nodes through chain methods.

## Transforms and templates

Field `transform` accepts one operation or an ordered list and runs before
`template`. Use `seconds_to_ms` for Unix seconds and `date_to_ms` for timestamps.
Explicit offsets take precedence. With no options, ISO dates such as `2025-08-31`
use UTC midnight. A timestamp with a clock and no offset uses the daemon's local
timezone. For site wall times, specify an IANA timezone, for example
`{ "op": "date_to_ms", "format": "yyyy-MM-dd HH:mm:ss", "timezone": "Asia/Shanghai" }`.
Formats accept `yyyy`, `yy`, `y`, `M` through `MMMM`, `d`, `dd`, `EEE`, `EEEE`, `H`, `HH`,
`h`, `hh`, `a`, `m`, `mm`, `s`, `ss`, `.S` through `.SSS` and offsets `X`–`XXX` or `x`–`xxx`.
Quote literal letters as in `yyyy-MM-dd'T'HH:mm:ssXXX`. An explicit format
must match and defaults to `Asia/Shanghai`. A clock such as `HH:mm` uses
today's date in the selected timezone. Without a format, specifying a timezone
also supports dates such as `Aug 31 2025 12:30`. For labels such as `5m` or
`昨天 16:30`, use `relative_date_to_ms`, which defaults to UTC. This transform
and `parseRelativeDate` interpret a month and day in the reference timezone.
A date later in the calendar uses the preceding year. On January 2, `12-31`
and `12月31日` mean last December. A later time on the same day stays in the
current year. Explicit years and formatted dates keep their own calendar rules.
Durations without a direction, such as `3天` and `2小时`, refer to the past.
Use `2小时后` or `in 2 hours` for the future. Both date transforms return
`undefined` for impossible dates such as `2025-02-29`.

Templates support path/literal interpolation, `??` or `||` fallback, and one
trailing `url_path` / `url_query` encoder. `{% ... %}`, parentheses, and mixed
`??`/`||` chains are unsupported; use JavaScript for conditional logic.
`??` preserves empty text, `false`, `0`, and empty arrays; `||` replaces falsy
values. Both short-circuit. Missing inputs render as empty text while preserving
surrounding text. Templates produce strings except a whole-expression value in
`loader.fetchOptions.json`, which retains its JSON type.

Variables are supplied directly by the engine; there is no `scope` wrapper.
For example, write `{{ feed.params.user }}` and `{{ field.value }}`. Available variables
depend on the template location; unavailable paths fail validation:

| Location                              | Variables                                                                     |
| ------------------------------------- | ----------------------------------------------------------------------------- |
| Feed `metadata`                       | `feed.params`, `feed.paramLabels`                                             |
| Loader `url`, `query`, `fetchOptions` | `feed.params`                                                                 |
| HTML extraction `.template`           | `feed.params`, `feed.paramLabels`, `field.value`, `request.url`               |
| JSON item extraction `.template`      | HTML variables plus `item`                                                    |
| JSON loader metadata `.template`      | HTML extraction variables; nested `items/fields` additionally provides `item` |
| Radar `patch.params`                  | `radar.path`, `radar.query`                                                   |
| Radar metadata strings                | `feed.params`, `feed.paramLabels`, `radar.page`, `radar.path`, `radar.query`  |
| Radar metadata extraction `.template` | HTML extraction variables                                                     |

`field.value` is the selected value after transforms. JSON `item` is the original
current collection element; nested `items/fields` switches `item` while `feed`
and `request` stay fixed. HTML uses CSS selection into `field.value` and exposes
no extracted-field `item` object. Use `select` to read the complete JSON response
for loader metadata. Templates never inherit variables from parent JSON objects.
Static `feed.params` names must be declared. `feed.paramLabels` names must refer
to select parameters. Fallbacks do not suppress invalid parameter references.

## Debug a Source

Use `client.feed.inspect({ feedId })` to check how snippets expand.
Use `client.feed.debug({ feedId, params })` to see the loader's items and
[request diagnostics](#request-diagnostics) in one call.

For an installed Feed, pass a qualified `feedId` such as `"github:issues"`.
To test a draft, write the [Source files](#source-files) in a temporary
directory outside the configured Sources. Replace the Source ID with its
absolute path on the NewsNext host and keep the same Feed key. Both methods
accept a directory (`/tmp/github:issues`), its `source.json`
(`/tmp/github/source.json:issues`), or a standalone manifest (`/tmp/github.json:issues`).

```js
const feedId = "/tmp/github:issues"
const { config, origins } = await client.feed.inspect({ feedId })
const { items, fetches } = await client.feed.debug({ feedId })
return { config, origins, sample: items.slice(0, 3), fetches }
```

Relative imports resolve inside the Source directory. Edit the files and run
again without installing the Source or reloading the catalog. Passing a path
always selects those files, even when an installed Source shares the same ID.
Draft runs in eval support browser network rules. Install the Source before
testing direct HTTP, commands or secrets.

### Inspecting expansion

`inspect` expands the Feed configuration without running the loader. The result
includes `config`, field `origins` and `omitted` paths. Origins and omissions use
JSON Pointer paths. Origins name `snippets._`, a selected snippet, or `feed`.
Arrays have one origin. Callback references remain strings. Inspection accepts
incomplete manifests and evaluates no Source module, request or browser credential.

### Test requests

`debug` executes the loader directly, bypassing the shared Feed result cache.
Read normalized NewsItems from `result.items` in Source order, before collection
sorting. For an installed Feed's ordered collection with positions, use
[`client.feed.load`](sdk.md#loading-data).

For a feed URL, test the standard parser first:

```js
const result = await client.feed.debug({ feedId: "rss:feed", params: { url: "https://example.com/feed.xml" } })
return { execution: result.execution, sample: result.items.slice(0, 3) }
```

Registered Feeds use their manifest permissions and stored Source secrets.
For `FEED_LOGIN_REQUIRED`, open `loginUrl` and rerun. Pass large numeric IDs as strings.

### Request diagnostics

Each run returns up to 100 request traces in `result.fetches`. The array is
empty when no requests were traced. If execution fails, check
`error.diagnostics` for any traces collected before the failure.
Traces report stage, browser ID,
queue, header and total durations, status and consumed bytes. They omit bodies,
credentials and query values.

The daemon checks `ctx.fetch` against the Feed's network rules before
sending a request. Browser rules use the connection selected in Settings →
Connections. Radar inspects its issuing browser's page. Switching connections
cancels stale browser work. Native and browser requests share the daemon's
hostname scheduler. Use `ctx.fetch` for signed requests and pass the computed
URL, parameters or headers from JavaScript.
`ctx.secrets` is always a mutable record of temporary values from the selected
browser. Write `ctx.secrets.accessToken = refreshedToken` or use
`Object.assign(ctx.secrets, updates)`; subsequent reads immediately see the change.
Delete a property or assign `undefined` to clear its browser-session override.
The runtime sends declared, cacheable changes back to that same browser when the
loader settles, including after a loader error, and awaits acknowledgement before
finishing. A browser write failure fails the execution. The daemon does not persist credentials.
Browser-session caches expire when the browser exits; changes to the website's
stored value invalidate refreshed overrides. `cache: false` values are read on
each execution and never cached.
For a website-managed localStorage credential, `cache: false` and
`refreshWhen: 401` allow a same-origin HTTPS request page to renew it when a
tab request returns a configured HTTP error status and the loader throws
`FeedLoginRequiredError`. Use `refreshWhen: [401, 403]` for several statuses.
Use this with loaders that can safely run again with a replacement credential.

## Validate

Run each changed Feed with default and representative non-default parameters:

```js
const result = await client.feed.debug({ feedId: "<source-id>:latest", params: { topic: "technology" } })
return { execution: result.execution, itemCount: result.items.length, sample: result.items.slice(0, 3) }
```

Check the complete result for meaningful titles/URLs, publication times, order,
timeline/ranking/list semantics, collection metadata, authors, stats, and media. Exercise
relative URLs, redirects, non-ASCII text, missing optional fields, and login
failures. The daemon retains up to 50 items. Empty results fail unless explicitly
allowed. For an inbox, use `metadata.type: "list"` and set `loader.allowEmpty`
on a JSON or HTML loader, or return `{ items, allowEmpty: true }` from a custom
loader. A missing array or rows that all fail extraction still fail validation.
Keep diagnostic probes out of delivered Source files.

If Radar is present, verify matching pages and state variants in the browser.
Report transport choice, runtime coverage, and any remaining browser/authentication
limits; keep credentials and transient session/debug data out of delivered files.

## Using Feed data in other scripts

Source callbacks have no business SDK access. Keep translations, summaries and
other Action calls in a consuming Widget or eval script. Read
[LiveCard snapshots](sdk.md#loading-data) or [history](history.md) to reuse
collected data without executing the Feed again.
