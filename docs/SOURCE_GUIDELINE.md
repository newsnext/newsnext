# Source and Feed authoring guide

A Feed collects one chosen stream, describing its platform, collection and items.
Authors supply facts; the UI allocates titles, images and annotation.

## Source and Feed

Sources live in the daemon configuration's `sources/` directory, never in an
app workspace package. Each Source uses `<source-id>/source.json` as its static
manifest. Optional JavaScript or TypeScript modules provide named `load` or
`request` callbacks. A Feed ID is `<source>:<feed>`. Pure declarative manifests
may also use the standalone `<source-id>.json` shorthand.

`baseUrl` belongs to the Source root and is carried as `feed.source.baseUrl`,
never as a Feed or snippet property. Templates and extraction remain literal
until the Source produces a complete request or declared URL field. Only values
beginning with `/` use the base; `//host/path` follows standard URL resolution.
Other addresses, including `path` and `../path`, are not implicitly completed.

Catalog resolution and validation read the manifest without evaluating author
modules. Callback references use `"./loaders.js#loadLatest"`.
Paths are relative to the manifest, must remain inside its directory (including
symlinks), and must name `.js`, `.mjs` or `.ts` files. Modules use ESM and explicit
relative extensions. Missing files fail definition validation; missing or
non-function exports fail when that callback executes. Only the selected
callback's module is imported, along with that module's own dependencies.

Prefer JSON, HTML or RSS with a declarative `url` or `exec`. If obtaining
the response requires code, use `request(params, ctx)` and keep extraction
declarative. Use `type: "custom"` with `load(params, ctx)` when building the
final result needs JavaScript, such as merging and deduplicating multiple
streams. Keep complex branching in code instead of long field expressions.
References work in snippets. Source metadata, parameters, network rules, secrets
declarations and Radar rules stay in JSON. Execution results may supply dynamic
metadata. Keep callback helpers and their licenses with the Source.

Declare `feeds` as an array, with a unique local `id` on each Feed. IDs contain
no colons or whitespace and must not be `__proto__`, `constructor` or `prototype`.
Loading validates all IDs and snippet references, expands the selected Feeds and
indexes them by ID for runtime access; full Feed IDs remain `<source>:<feed>`.

`snippets` defines configuration fragments. The optional `_` fragment applies to
every Feed automatically. A Feed selects additional fragments with `use: ["json"]`.
Merge order is `_`, then `use` in list order, then the Feed's own configuration.
Objects merge recursively; arrays and other explicit values replace earlier
values. The same rule applies at every field, including loaders, without
type-specific behavior.
Unknown snippet names are errors. Snippets cannot contain `id`, `use` or `omit`,
so they cannot reference other snippets. Complete configurations are validated after
expansion. `snippets`, `use` and `omit` are absent from runtime Feed configuration;
writing equivalent complete Feed configurations has the same behavior.
For different loader kinds, select different fragments explicitly.

A Feed may declare `omit: ["loader.fields.publishedAt"]` to remove fields after
all merging, including its own overrides, and before complete validation.
Paths use dot-separated object keys. Missing paths are ignored; scalar values
and array elements are not traversed. Remove an entire array by naming its field.
Deletion does not remove empty parent objects. Removing a required field causes
validation to fail. `omit` applies only to that Feed and never mutates snippets.

Source schema validates only identity, Feed IDs and authoring directives. Feed
configuration fragments are opaque: loader, parameter, metadata and other field
validation runs against the complete Feed after expansion and omission, using
`feed.json`. Parameter definitions must be complete in that expanded Feed. Do not broaden
network or cookie permissions to shorten configuration.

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
    { "id": "latest", "use": ["json"], "loader": { "url": "/latest" } },
    { "id": "special", "loader": { "type": "custom", "load": "./loaders.js#loadSpecial" } }
  ]
}
```

The built-in `rss:feed` is available for LiveCard creation, RSS subscriptions
and OPML imports. It requires no `sources/rss.json` and cannot be overridden by
configuration or plugins. It appears in the LiveCard picker and supports direct
Feed lookup, but stays out of ordinary Source, Feed and settings catalogs.
Its descriptor and execution are implemented in Go without a
Source definition, discovery, lazy initialization, dependency tracking or JS VM.
RSS requests default to native HTTP without a browser session, network
allowlist or hostname throttling. They retain cancellation, response limits
and bounded retries. An omitted URL defaults to Hacker News
(`https://news.ycombinator.com/rss`). An explicitly blank URL is invalid.
Parsing and content normalization reuse the Go processors.

For subscriptions that need browser access, put an optional `rss.json` in
the configuration root alongside `sources/`. The daemon validates it at
startup. Restart the daemon after edits. The only supported key is `network`.

```json
{
  "network": [
    { "host": "forum.example", "path": "/feed", "transport": "extension.fetch", "credentials": "include" }
  ]
}
```

Open `newsnext://rss?add_feed=<encoded-feed-url>` to preview an RSS subscription
in the desktop Radar panel. Encode the entire feed URL as one query value.
Use `newsnext-dev://rss` with the same parameter for development.

The first matching GET network rule selects the transport for each RSS URL,
including manual and OPML subscriptions.
Browser routes use the selected browser, its session cache and the shared
request queue. They reject redirects and pause scheduled
collection while disconnected. Restrict credentialed access to the exact
HTTPS host and the narrowest applicable path. Direct and unmatched URLs
keep the native RSS request policy.

```json
{
  "title": "Example",
  "color": "blue",
  "baseUrl": "https://example.com/",
  "feeds": [
    {
      "id": "latest",
      "network": [{ "host": "example.com" }],
      "metadata": { "title": "Latest" },
      "loader": {
        "type": "json",
        "url": "/articles",
        "items": "data.items",
        "metadata": { "id": "feed.id", "title": "feed.name", "icon": "feed.image", "url": "feed.url" },
        "fields": { "title": "title", "url": "url" }
      }
    }
  ]
}
```

Source `title/icon/color/category` describe the platform. When `icon` is omitted,
the UI derives the platform favicon from Source `baseUrl` using the configured
icon service template. Feed metadata URLs do not affect the Source icon.
Source icons without a usable URL, or whose image fails to load, use the default avatar.

`metadata` describes the actual account, playlist, repository, topic or feed. It owns
`id/icon/url`, an ordered `title` array, optional `description`, supplementary
`info`, and `type: "list" | "ranking"`. Titles contain plain text and entities
`{ id?, name, icon?, url? }`. A variant such as "Issues" or "Latest" is another
text segment. A text-only segment is a string, such as `"Hottest"`; use an entity
object when it carries identity, a link or an image. A single text title may be
written as `title: "Hottest"` and normalizes to `["Hottest"]`. Descriptors and
collected data contain title arrays. Keep collection URL, ID and icon in metadata;
title entities represent additional identities. Keep base titles and filter labels
as separate segments, such as `["排行榜", label === "全部" ? "" : label]`;
normalization omits empty segments.

Give the Feed a static `name` for search and the default card title. Omit
`metadata.title` for a fixed title. For a parameterized subscription, use a
readable parameter or select label in `metadata.title`. For opaque IDs, keep
the generic name until the loader returns a display name.

Feed `metadata` supplies shared defaults through `feed.params` and
`feed.paramLabels`. Put parameter-derived titles and canonical URLs here once.
The loader supplies dynamic titles from the regular collection response.
Radar identifies the Feed and fills parameters. Use Radar `patch.metadata`
only for useful facts already visible on the open page that neither the
parameters nor the regular response provide, such as a list name.
Skip extraction when the name is missing. Avoid copying the current page URL.
Missing fields retain earlier defaults. A supplied title replaces the complete
array, so include its variant segments when a loader replaces a name.
A failed request retains the last successful result. Never infer collection
ownership from the first item or a repost author. Use an upstream collection
response, explicitly matched account information or known parameters. Do not make
an extra request just for a name.

For example, repository identity and the feed variant can be shared:

```js
metadata: {
  title: ["{{ feed.params.owner }}/{{ feed.params.repo }}", "Issues"],
  url: "https://github.com/{{ feed.params.owner | url_path }}/{{ feed.params.repo | url_path }}/issues",
},
```

Feed descriptors retain templates. Loaded snapshots contain resolved defaults
for their actual parameters. Loader results and personal overrides stay literal.

## Item information

Every normalized item has a non-empty `title` array and `url`. Optional `id` is a
non-empty opaque stable string within the Feed stream. Atom IDs, RSS GUIDs and
JSON Feed IDs are preserved automatically. Declarative loaders may extract `fields.id`;
custom loaders may return `id`. Identity uses this ID when supplied and otherwise
falls back to the exact URL, including fragments. IDs never undergo URL resolution.
Changing a link with the same ID updates one item rather than creating a new one.
Historical observations preserve the URL that was collected at that time. `publishedAt` uses milliseconds;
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

JSON strings are JMESPath expressions; HTML strings are CSS selectors.
JSON extraction follows JMESPath Community: raw strings decode escaped
backslashes and single quotes, while sequences such as `\n` remain literal text.
Use single-quoted raw strings for text constants. Backtick literals must contain
valid JSON, including double quotes around JSON strings; legacy literals are disabled.
Objects use `select`, `attr`, traversal, `transform` and `template`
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
          "id": { "select": "id", "template": "example:artist:{{ field.value }}" },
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

Templates support path/literal interpolation, `??`/`||` fallback and a trailing
`url_path`/`url_query` encoder. Tags are rejected. Use `loader.query` for query
parameters, `transform` for conversions, and JavaScript for conditional logic.
Numeric formatting can use `number_format`, including percent formatting.
Opaque numeric identifiers should be text parameters with string defaults.

Use `seconds_to_ms` for Unix seconds and `date_to_ms` for ISO timestamps.
Explicit offsets take precedence. For wall times, specify an IANA timezone,
for example `{ "op": "date_to_ms", "format": "yyyy-MM-dd HH:mm:ss", "timezone": "Asia/Shanghai" }`.
The declarative loader accepts calendar tokens `yyyy`, `yy`, `y`, `M` through
`MMMM`, `d`, `dd`, `EEE`, `EEEE`, `H`, `HH`, `h`, `hh`, `a`, `m`, `mm`, `s`, `ss`,
fractional seconds `.S` through `.SSS`, and offsets `X` through `XXX` or `x`
through `xxx`. Quote literal letters, as in `yyyy-MM-dd'T'HH:mm:ssXXX`.
A format without a timezone defaults to `Asia/Shanghai`. Unsupported tokens
fail validation.

`relative_date_to_ms` reads labels such as `5m`, `2 hours ago`, `昨天 16:30`
and `08-31 16:30`. It uses the configured timezone (UTC by default) to resolve
relative days and the current year for month/day labels.

Template variables are supplied by the engine according to the field location:

| Location                              | Available variables                                                           |
| ------------------------------------- | ----------------------------------------------------------------------------- |
| Feed `metadata`                       | `feed.params`, `feed.paramLabels`                                             |
| Loader `url`, `query`, `fetchOptions` | `feed.params`                                                                 |
| HTML extraction `.template`           | `feed.params`, `feed.paramLabels`, `field.value`, `request.url`               |
| JSON item extraction `.template`      | HTML variables plus `item`                                                    |
| JSON loader metadata `.template`      | HTML extraction variables; nested `items/fields` additionally provides `item` |
| Radar `patch.params`                  | `radar.path`, `radar.query`                                                   |
| Radar metadata strings                | `feed.params`, `feed.paramLabels`, `radar.page`, `radar.path`, `radar.query`  |
| Radar metadata extraction `.template` | HTML extraction variables                                                     |

Write `{{ feed.params.user }}` or `{{ field.value }}` directly. There is no `scope` wrapper.
Unavailable variables fail Feed template validation. Variable names are not
looked up from parent JSON objects, and interpolated values are not evaluated again.
Static names under `feed.params` must be declared by the Feed. Names under
`feed.paramLabels` must refer to select parameters. These checks also apply to
fallback operands and references inside computed keys.

`feed` and `request` always describe the enclosing Feed execution. `radar` always
describes the matched page. `field.value` is the value after selection and
transforms, before interpolation. JSON `item` is the original current collection
element; nested `items/fields` switches only `item`, retaining the same Feed and
request. Rendering one field never changes the input seen by another field.
HTML elements are read through CSS selection into `field.value`; HTML templates
cannot access other extracted fields through `item`. Complete-response JSON
extraction belongs in `select`, including loader metadata.

## Structured loaders

Feeds and Widgets combine one input with one format. Go reads bytes from the
input and applies the selected parser, field transforms and templates. It compiles
the rules when the Source is resolved, without executing commands or callbacks.
Only `request` and `custom` run JavaScript during Feed loading.

| Input         | Configuration                              | Available formats |
| ------------- | ------------------------------------------ | ----------------- |
| HTTP          | `url`, optional `query` and `fetchOptions` | JSON, HTML, RSS   |
| Local command | `exec: [command, ...args]`                 | JSON, HTML, RSS   |
| Callback      | `request`                                  | JSON, HTML, RSS   |

Use `"request": "./loader.js#request"` to customize how data is obtained.
Like `load(params, ctx)`, `request(params, ctx)` receives `fetch`, `exec`,
`secrets`, `signal` and `resolveUrl`. Return a `Response` for the selected parser.
For example, with a network rule for the Source host:

```js
export function request(params, ctx) {
  return ctx.fetch(ctx.resolveUrl("/news"), { searchParams: { page: params.page } })
}
```

Choose exactly one input. Only `url` accepts `query` and `fetchOptions` and
provides `request.url` in templates. A callback owns its URL and options.
The Source or Widget `baseUrl` resolves root-relative item URLs for all inputs.
HTTP and callback bodies are limited to 16 MiB. A local command shares 4 MiB
between stdout and stderr. Built-in `rss:feed` subscriptions run entirely in Go.

`fetchOptions` accepts `method`, `headers`, `timeout` and either a string `body`
or a `json` value. The default method is GET. GET and HEAD cannot have a body.
Set `timeout` in milliseconds per attempt, from 1 to 60,000 (default 10,000).
Only GET retries transient failures, up to three retries. For custom HTTP
behavior, use `request` with `ctx.fetch`.

`query` replaces existing values in place and appends new keys in declaration
order. Null and empty values remove a key. Limit the configuration to 10,000
keys and both rendered parameters and the encoded query to 100,000 bytes each.

## Local commands

Choose the input independently of the format. Set `loader.url` for HTTP or
`loader.exec` for a local command. In both cases, `loader.type` selects the
`json`, `html` or `rss` parser. For example, use the JSON loader with GitHub CLI.
The Feed or Widget grants permission separately from the invocation.

```json
{
  "id": "reviews",
  "network": [],
  "exec": [{ "command": "gh", "args": ["search", "prs", "--review-requested=@me", "--state=open", "--json", "title,url"] }],
  "metadata": { "type": "list" },
  "loader": {
    "type": "json",
    "exec": ["gh", "search", "prs", "--review-requested=@me", "--state=open", "--json", "title,url"],
    "allowEmpty": true,
    "fields": { "title": "title", "url": "url" }
  }
}
```

The first element of `loader.exec` is a literal command name. Each following
string is one argument, including after interpolation such as `{{ feed.params.repo }}`.
Catalog validation checks the name and literal arguments against the rules.
The daemon checks the complete rendered invocation before execution.
With `exec`, omit `url`, `query`, `fetchOptions` and `request`. After a zero exit
code, the loader reads stdout as response bytes. HTML decoding, JSON extraction
from HTML via `embeddedJson`, RSS parsing, selectors, transforms and metadata work
as for HTTP. There is no request URL. Use `baseUrl` for root-relative fields.
Set `loader.allowEmpty` on JSON or HTML Feeds to accept an empty selection.
A missing JSON array or rows that all fail extraction still fail validation.

A custom loader may call `await ctx.exec("gh", ["api", "notifications"])`
when its Feed declares `"exec": [{ "command": "gh", "args": ["api", "notifications"] }]`.
Rules may come from snippets. Widget loaders declare them at the manifest root.
Use `network: []` for a Feed that makes no HTTP requests through NewsNext.

The daemon matches the executable name and entire argument vector literally.
Omitting `exec` grants nothing. An empty `args` permits only a bare invocation.
Omitting `args` grants every operation the command accepts. Only install trusted
definitions. Commands run as the daemon user and can access files, credentials
and networks independently of Feed network rules. Keep credentials out of
manifests and arguments. Treat all params and Widget inputs as untrusted.

The daemon looks up the executable on PATH (also Homebrew locations on macOS)
and runs it directly in a fresh temporary directory with a limited environment
and no interactive input. Each load can issue eight calls, with four commands
running across the daemon at once. A call has 30 seconds including queue time
and 4 MiB of combined output. Cancellation, policy violations, startup errors
and limits reject the promise. Check `exitCode` before using `stdout` or `stderr`.
For an inbox that can legitimately be empty, return `{ items, allowEmpty: true }`
after successful parsing and use `metadata.type: "list"` to drop resolved entries.

## Custom loader processing

Custom loaders use ordinary JavaScript for requests, field mapping, filtering,
sorting and metadata. Use `ctx.fetch` for the current transport, retries, timeout,
network rules and cancellation. Parse JSON with `response.json()` and HTML
with `parseHtml(html)`. The SDK does not expose declarative loaders as callable
helpers.

Import `parseHtml`, `htmlToMarkdown`, `parseRss` and `fieldTransforms` from
`@newsnext/sdk/source` for reusable processing. These functions process supplied
data without network requests, field configuration or template interpolation.
HTML and RSS parsing and HTML-to-Markdown reuse the execution-local Go processors.
`parseRss(stringOrUint8Array)` accepts RSS, Atom and JSON Feed, returns
`{ items, metadata? }` with source URLs and HTML bodies intact, and throws on
invalid input. Custom loader output converts `content.html` to Markdown at the
Source boundary. Use `htmlToMarkdown(html, baseUrl)` to convert earlier or supply
an explicit base for links and images. These functions also work in `eval`; no
Feed context is required. Parser limits and execution cancellation still apply.

```js
import { fieldTransforms } from "@newsnext/sdk/source"

export async function loadLatest(params, ctx) {
  const marketType = { cn: 12, hk: 13, us: 11 }[params.market]
  const response = await ctx.fetch.get(ctx.resolveUrl("/stocks"), {
    searchParams: { type: marketType },
  }).json()
  return {
    items: response.data.items.map(item => ({
      title: fieldTransforms.strip_html(item.name),
      url: ctx.resolveUrl(item.url),
    })),
  }
}
```

Custom return values are literal and receive final output validation without URL
rewriting. Use `ctx.resolveUrl(value)` for root-relative requests and results;
use `new URL(value, baseUrl).href` for page-relative links or a different origin.
The resolver does not interpolate text. Custom code fails normally when a
request, parser or transformation fails; there is no declarative options
prevalidation during execution.

Keep request mappings, conditional logic and module constants in JavaScript.
Select parameter labels are derived from `params.values` as `feed.paramLabels.<key>`
for metadata and extraction templates. They reflect validated values;
request and Radar parameter templates use values only. Other parameter kinds have no
label entry. Catalog and Radar resolution never evaluate Source modules.

## Presentation and persistence

Automatic timeline LiveCards maintain a bounded display snapshot when collecting data,
deduplicate by explicit ID (falling back to URL) with the latest collection winning, and keep the newest 50
items ordered by publication time. Fewer available items remain fewer than 50.
Feed version or parameter changes start a new snapshot. List and ranking feeds
replace their items on refresh. History retains each actual collection rather
than the accumulated display snapshot. Both commit in one history-database transaction.
Cards sharing the same dataset and collection timestamp can reuse the same result.
Conflicting content, item order, metrics or metadata at that timestamp aborts the refresh.
Reads fetch the prepared card projection by ID without scanning observations. A missing timeline snapshot initializes from its exact history dataset on refresh;
initialization persists even with fewer than 50 items.
Subsequent refreshes merge at most 50 new and 50 saved items without scanning history.

Presentation preserves collected facts and readable entity names through image
loading/failure. It deduplicates entities by ID or URL and pictures by URL.
See [Feed information allocation](DESIGN_GUIDELINE.md#feed-information-allocation)
for placement and rendering rules.

LiveCard `patch.metadata` stores personal `title`, `badge`, `desc`, `home` and
`type` overrides. LiveCard `metadata` stores defaults supplied by Radar or OPML.
Each field resolves from personal overrides, then loader facts, card defaults
and Feed defaults. Resetting overrides restores automatic values. Changing
parameters clears card defaults tied to the previous selection.

## Inspecting snippet expansion

From the app checkout, inspect a registered Feed without executing its loader:

```sh
bun run cli eval 'return await client.actions.developer.inspectFeed({ feedId: "github:issues" })'
```

The same Action accepts `{ sourceId, source, feedId }` for a supplied manifest;
`feedId` is the local key in that form. Supplied manifests need no module files
or browser connection. Inspection validates the static authoring structure and
expands only the selected Feed; it can show incomplete or conflicting expanded
configuration before runtime validation. Use `sources:validate` for full validation.
Schema errors for expanded fields include the authored Feed or snippet path when
the field has an identifiable origin.
Registered inspection uses the catalog's available authored Source; built-in RSS
has no Source manifest.

The result contains `feedId`, `config`, `origins` and `omitted`. `config` is the
expanded authoring configuration before runtime normalization or interpolation;
callback references remain strings. `origins` maps JSON Pointer paths such as
`/loader/fields/title` to `snippets._`, `snippets.json` or `feed`. Arrays are single
values. Pointer keys escape `~` as `~0` and `/` as `~1`. `omitted` lists paths
actually removed, also as JSON Pointers; nonexistent omissions are absent.
Inspection does not import Source modules, execute requests or read browser secrets.

## Network rules

`network` is the Feed loader's required outbound allowlist. The daemon sends
each HTTP request only after it matches a declared rule, including requests
using `direct`. Declare `network` on the Feed or inherit it from a snippet.
Use `[]` when the loader makes no HTTP requests.

```json
{
  "network": [
    {
      "host": "api.example.com",
      "pathPrefix": "/public"
    },
    {
      "host": "api.example.com",
      "path": "/account/feed",
      "transport": "extension.fetch",
      "credentials": "include"
    },
    {
      "host": "api.example.com",
      "path": "/page/feed",
      "methods": ["POST"],
      "transport": "extension.fetch",
      "context": "https://example.com/home"
    }
  ]
}
```

`host` matches the exact HTTPS host on the default port. Use `*.example.com`
to match the domain and its subdomains. For an exact host, include a non-default
port in `host` and set `scheme: "http"` when needed.
`methods` defaults to `["GET"]`. Set a literal `path` or a segment `pathPrefix`
to limit the rule to a route.
The daemon takes the first matching rule in array order. Put specific routes
before broader rules when they need different transport or credentials.

`transport` defaults to `direct`. The selected browser provides two transports.

- `extension.fetch` runs in the extension background by default. It applies
  `Origin`, `Referer`, and `User-Agent` from the authorized request using Chrome DNR.
  Set `context` to an HTTP(S) page URL to run fetch in a tab instead. NewsNext reuses a tab on that origin or opens the
  URL in the background. Tabs it opens close after one minute, once their
  requests finish. Activating or pinning the tab keeps it open. The request
  follows the page's CORS policy and browser header restrictions. The URL, query,
  payload and authorization logic still come from the loader or JavaScript callback.
- `extension.render` opens the requested URL in a temporary tab, waits for
  the page to load and optionally waits for a CSS selector (`waitFor`). It
  returns the main document's rendered HTML as UTF-8 and closes the tab even
  on timeout or cancellation. Use it for an HTML loader or `ctx.fetch` when
  the initial response lacks items. Choose a selector that matches a loaded
  item rather than a placeholder. The request deadline includes the wait.
  Specify an exact HTTPS host and GET. Rendering uses the selected browser's
  session in a temporary background tab in a regular window.
  Do not set `credentials`, `context`, custom headers
  or a body. Navigation may follow redirects, but a changed URL or a reported
  redirect rejects the snapshot. Page scripts and subresources load normally.
  The snapshot is limited to 16 MiB. The response uses the navigation status
  when available and otherwise reports 200. Original response headers are
  unavailable. Image proxy and built-in RSS rules do not support rendering.

```json
{
  "network": [
    {
      "host": "example.com",
      "path": "/latest",
      "transport": "extension.render",
      "waitFor": "article h2 a"
    }
  ],
  "loader": {
    "type": "html",
    "url": "https://example.com/latest",
    "items": "article",
    "fields": { "title": "h2", "url": { "select": "h2 a", "attr": "href" } }
  }
}
```

Background and tab transports omit site credentials by default. Add
`credentials: "include"` only with an exact HTTPS host.
Feeds with `secrets` require an extension rule, and their loaders can send
requests only through an extension transport. A tab rule can open its page
before reading declared local storage from the same origin.
For non-rendering requests, redirects stop at the response that issued them.

Set loader headers in `fetchOptions.headers` for any URL input, or pass `headers`
to `ctx.fetch` in a callback.

For website-managed localStorage credentials, `cache: false` and
`refreshWhen: 401` let the same-origin HTTPS request page renew a rejected
credential. Use `refreshWhen: [401, 403]` to match several statuses. A tab
request must return a configured HTTP error status and the loader must throw
`FeedLoginRequiredError`. If the website writes a new value, the loader runs
once more, so its requests must be safe to replay.

## Image proxy

The daemon loads public images directly by default. Add `imageProxy` only for
images that need extra request headers or a different transport. The proxy
sends `GET` and uses the first matching rule in array order. It accepts the same
host and path options as `network`, with direct, background or tab transport.

```json
{
  "imageProxy": [
    {
      "host": "*.cdn.example.com",
      "headers": { "Referer": "https://example.com/" }
    }
  ]
}
```

Direct image proxy requests connect to public IP addresses. The daemon checks
the resolved address before connecting. Images requested with browser
credentials bypass reusable image caches.

## Execution and verification

- Apply `snippets._`, then the Feed's `use` list in order, then its own configuration. Objects
  merge recursively; arrays and other explicit values replace earlier values.
  The expanded configuration must be valid and complete.
- JSON fields accept JMESPath extraction options; HTML fields accept CSS extraction
  and traversal options. Options from another loader kind and unknown
  `stats`/`mark`/`content`, secret or network-rule keys are rejected. JSON/HTML
  loaders require `fields.title` and `fields.url` after snippets are expanded;
  choose exactly one of `url`, `exec` and `request` after expansion.
- The HTML loader parses and extracts selected values in Go, then applies field
  templates and conversions in JavaScript. `strip_html` and collected
  HTML-to-Markdown also use direct Go host methods. Loader syntax and
  `fieldTransforms` calls are unchanged.
- `parseHtml(html)` is built into the NewsNext script runtime and uses the Go
  HTML processor. Import it from `@newsnext/sdk/source` or
  `@newsnext/sdk/source/html` in `newsnext eval`, Sources and internal scripts.
  `hash` and `fieldTransforms.strip_html` also call Go directly. The SDK does not
  provide standalone JavaScript or Cloudflare Worker backends. Public node and
  selection types belong to the SDK; script call syntax stays unchanged.
- The shared HTML API covers selection (`find`, `filter`, `not`, `is`, `has`),
  traversal (`parent`, `parents`, `closest`, `children`, `contents`, `next`, `prev`,
  `siblings`), collections (`get`, `toArray`, `each`, `map`, `eq`, `first`, `last`,
  `slice`, `add`, `addBack`, `end`) and mutation (`clone`, `remove`, `empty`,
  `text`, `html`, `attr`, `removeAttr`, `append`, `prepend`, `before`, `after`,
  `replaceWith`). Nodes expose read-only type, name, data, attributes and links;
  modify them through chain methods. Callbacks execute in JavaScript.
- Go selectors use Cascadia and support leading `>` child selectors,
  `:has(...)` including child selectors, case-sensitive `:contains(...)`,
  `:matches(...)`/`:is(...)`/`:where(...)`, and terminal `:first`, `:last`, `:eq(n)`,
  `:lt(n)`, `:gt(n)`, `:even`, `:odd`. Positional filters inside `:is`,
  `:matches` and `:where` are unsupported. Unsupported selectors throw; the API does
  not expose all Cheerio extensions or XML/parser options. HTML trees retain the
  SDK's non-browser parsing behavior, including table children and textarea text.
- JSON loaders with `embeddedJson` reuse the Go HTML extractor to read the first
  matching element's text or decoded attribute. JSON parsing stays in JavaScript,
  preserving JSON root values and errors. Native DOM handles are local to each
  execution, with bounds on input, nodes, depth and cumulative allocation.
- Source-level `baseUrl` is an absolute HTTP(S) URL without credentials. Request
  templates and query composition finish before URL resolution and network
  checks. Declared item and metadata URL fields finish selection, transforms,
  interpolation and valid-entity assembly before root-relative URL completion.
  Text, match paths, query values and arbitrary custom-loader return objects are
  not traversed or rewritten. Feed storage and presentation consume the results.
  Page-relative addresses without `/` need an explicit `absolute_url` transform
  or author-provided absolute URL.
- Custom loaders return `{ metadata?, items }`; results retain at most 50 items.
  Empty results are errors. Item order is preserved unless `sortByTimestamp` is set.
- `ctx.secrets` is a mutable record of temporary values from the selected browser.
  Assign properties directly, such as `ctx.secrets.token = refreshedToken`.
  Delete a property or assign `undefined` to clear its browser-session override.
  When the loader settles, declared, cacheable changes are acknowledged by that
  same browser's session storage; daemon configuration, Workspace and SQLite never
  store credentials. A browser write failure fails the execution.
- All Source loaders send HTTP requests through `ctx.fetch`. Native routes
  can run with the extension offline. Browser routes use the connection selected
  for the execution. All transports share the daemon's
  [hostname scheduler](../skills/newsnext-sdk/references/sdk.md#execution).
- Radar fills declared Feed parameters from same-name captures in the matching
  path. For `/:owner/:repo/issues`, declare `owner` and `repo` on the Feed and
  omit their mappings. Use `patch.params` for query values, renames, fallbacks
  and overrides. An explicit mapping owns its key even when it yields no value.
- Radar `patch.params` keys must reference parameters declared on the resolved Feed,
  including inherited definitions. Literal string values must satisfy the parameter
  constraints; template and page-derived values are validated during matching.
- Radar `match.query` lists required query keys. Each must have a nonblank value (the final value for repeated keys);
  missing, empty and whitespace-only values do not match. It does not constrain
  the actual value, so it cannot distinguish two routes by a query value alone.
- Remote Feed images use the Feed's `imageProxy` rules and a separate concurrency
  limit. App-owned images and the built-in RSS Feed use the app's native policy.
- Use `extension.render` to collect dynamic HTML. Report required sign-in with
  `FeedLoginRequiredError` so the user can open the login page from the card.
- `client.run({ feedId, debug: true })` returns bounded
  [request diagnostics](../skills/newsnext-sdk/references/sdk.md#request-diagnostics).
- Bump `version` when behavior or collected shape changes.
- Validate from the app with `bun run sources:validate <directory-or-manifest>`.
  An explicit `source.json` uses its parent directory name as the Source ID.
  Validation checks known declarative request URLs and methods against the Feed's
  first matching network rule without sending requests or running callbacks.
  Run representative Feeds through `bun run cli eval` and exercise signing and request helpers with
  mocked responses to check runtime dependencies before live collection. Verify full results,
  Radar creation, persistence and reset behavior, not only schema acceptance.

Authoritative manifest and callback types: `packages/sdk/src/source/definition.ts` (`SourceManifest`, `SourceFunctionReference`, `FeedLoaderDefinition`),
`packages/sdk/src/models/source.ts`, `packages/sdk/src/models/feed.ts`, `packages/sdk/src/models/items.ts`.
Runtime ownership is defined in [AGENTS.md](../AGENTS.md#runtime-and-data-boundaries).

Schema definitions are organized under `packages/sdk/src/schemas/` by Source,
loaders, fields, metadata, Radar and request rules. Generated authoring schemas
start at `skills/newsnext-sdk/references/schemas/source.json` and reference modules
in its `source/` directory, plus the shared `params.json`. Keep those files together.
SDK schema exports remain self-contained for synchronous validation.
`definitions.ts` also registers the schemas used for runtime checks. Run
`bun run schemas:generate` after changing a definition or that registry; the same
command updates the authoring JSON schemas, compiled checks and their lookup.
SDK builds and `bun run verify` check generated-file freshness.
