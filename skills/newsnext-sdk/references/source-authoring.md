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
JMESPath fields. For client-rendered items, use an HTML loader with `extension.render` and a matching `waitFor` selector.
For private APIs, use browser sessions, declared secrets and narrow network rules.
Keep cookies, access tokens, signatures and transient build values outside the manifest.

### Choose a loader

1. Prefer JSON, HTML or RSS with `url` or `exec`.
2. For signing, session retries or extracting a payload from a script, return
   a `Response` from `request(params, ctx)` and reuse the same parsers.
3. Use `custom` with `load(params, ctx)` to build the final result when merging
   streams, resolving dynamic metadata or handling complex item logic.

### Local commands

Select HTTP with `loader.url` or a command with `loader.exec`. Both inputs support
`json`, `html` and `rss` including embedded JSON in HTML.
Use `loader: { "type": "json", "exec": ["gh", "search", "prs", "--json", "title,url"], "fields": { "title": "title", "url": "url" } }`
when a command prints JSON. Declare a matching Feed or Widget `exec` rule.
Keep the program name literal. Each following argument can interpolate
`feed.params` and stays a single argument. The daemon checks rendered arguments. Omit all HTTP options including `url`. Standard JSON
selectors and transforms apply to stdout after a zero exit code. Set `loader.allowEmpty`
for valid empty arrays.

For trusted custom loaders, declare `"exec": [{ "command": "gh", "args": ["api", "notifications"] }]`
on a Feed or snippet and use `const { stdout, stderr, exitCode } = await ctx.exec("gh", ["api", "notifications"])`.
Check the exit code before parsing. No rule means no access. Arguments match exactly.
Use `args: []` for no arguments. Omitting `args` allows every invocation of the program.
Commands run on the daemon host with its user's privileges, independently of network rules.
Use fixed arguments without credentials. Each load allows eight calls, each limited to 30 seconds and 4 MiB.
For a valid empty inbox, use `metadata.type: "list"` and return `{ items, allowEmpty: true }`.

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
the URL in the background. Tab requests follow the page's CORS policy.
`extension.render` opens the request URL in a temporary background tab and
returns rendered HTML. For example, use
`{ "host": "example.com", "path": "/latest", "transport": "extension.render", "waitFor": "article a" }`.
The optional CSS selector waits for dynamic content after load. Use GET,
an exact HTTPS host and no custom headers, body, `credentials` or `context`.
Rendering uses the selected browser's session in a temporary background
tab in a regular window. A changed page URL rejects the snapshot. Rendering is unavailable
for image proxy and built-in RSS rules.
For background and tab requests, enable site credentials only on an exact
HTTPS host with `credentials: "include"`. Feeds with browser `secrets` use an
extension transport for every request.

Put query values, request headers, bodies and signatures in the loader
definition or callback.

### Image proxy

The daemon loads public images directly by default. Add `imageProxy` only for
images that need extra request headers or a different transport. The first
matching rule in the array wins.

## Source files

Discover existing Feeds with `client.actions.feed.list()` and inspect the Source
directory for the closest transport and parameter shape. Reuse field
semantics, not site-specific selectors or workarounds.

Use `<source-id>/source.json` for the static definition and optional `.js`, `.mjs`
or `.ts` helper modules beside it. Pure declarative Sources may use the standalone
`<source-id>.json` shorthand. A custom loader references a named export:

```json
{ "type": "custom", "load": "./loaders.js#loadLatest" }
```

```js
export async function loadLatest(params, ctx) {
  const response = await ctx.fetch.get("https://example.com/items").json()
  return { items: response.items }
}
```

Declare the origins used by the loader in the manifest. For JSON, HTML or RSS
with a custom request, use the same reference shape in `loader.request`.
The callback shares the `load` context and builds its own URL and options.
Only the built-in `url` input accepts `query` and `fetchOptions` and exposes
`request.url` to templates. `fetchOptions` accepts `method`, string-valued `headers`,
`timeout` (1–60,000 ms per attempt, default 10,000) and either a string `body`
or a `json` value. Use `request` for other options. The callback returns a
`Response` and Go parses its bytes, just as it parses HTTP and command output.

References also work in snippets. Paths must start with
`./`, stay inside the Source directory (including symlinks), and name a real module.
Validation checks definitions and file existence without evaluating author code;
named exports are checked when called. A module may export multiple callbacks.

## Custom loader processing

Custom loaders use ordinary JavaScript for requests, field mapping, filtering,
sorting and metadata. Use `ctx.fetch` for the retries, timeouts,
network policy and cancellation. Parse JSON with `response.json()` and HTML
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

Parameter definitions must be complete after snippets have been expanded.
Keep network/cookie permissions unchanged when factoring configuration.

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
    { "id": "special", "loader": { "type": "custom", "load": "./loaders.js#loadSpecial" } }
  ]
}
```

Start from one matching example:

- [RSS](examples/rss-source/example.json)
- [JSON API](examples/json-source/example.json): numeric parameter, JMESPath, structured query
- [HTML](examples/html-source/example.json): CSS selectors and ranking metadata
- [Custom callback](examples/custom-source/source.json): static manifest and named module export

Source schema checks the authoring envelope (identity, Feed IDs, `use`, `omit`
and snippet objects), without validating Feed field contents. Expand fragments
and apply omissions first, then validate each complete configuration with the
Feed schema. Loader, params, metadata and network checks belong to that stage.

Read only the relevant generated schema; keep its directory intact for `$ref`:

| Need                                | Schema                                             |
| ----------------------------------- | -------------------------------------------------- |
| Source root and snippets            | [Source](schemas/source.json)                      |
| Feed options and network rules      | [Feed](schemas/feed.json)                          |
| Loader and request options          | [Loaders](schemas/source/loaders.json)             |
| Extraction                          | [Fields](schemas/source/fields.json)               |
| Collection identity and annotations | [Metadata](schemas/source/metadata.json)           |
| Page discovery                      | [Radar](schemas/source/radar.json)                 |
| Request rewriting                   | [Request rules](schemas/source/request-rules.json) |
| Value conversion                    | [Transforms](schemas/source/transforms.json)       |
| User choices                        | [Parameters](schemas/params.json)                  |

Source callback modules use ESM and explicit relative extensions. Ship helper files
with the Source. `@newsnext/sdk/source` provides `parseHtml`,
`parseRelativeDate`, `fieldTransforms`, `FeedLoginRequiredError`, and
`hash(text, algorithm)`, which synchronously returns a hex digest from the Go host.
`nanoid(size = 21, alphabet?)` generates a Nano ID through the Go host;
`size` must be an integer between 0 and 256. The default alphabet is URL-safe;
a custom alphabet must contain 2–256 unique characters. Use a hex alphabet when
a request nonce or signature requires hexadecimal output.
`uuid()` generates a standard UUID v4 through the Go host. Use it when a website
requires UUID format, version and variant bits.
Algorithms are `MD5`, `SHA-1`, `SHA-256`, `SHA-384`, and `SHA-512`.
Configuration must be JSON-serializable. `loader.load` and `loader.request`
contain module#export references, including in snippets; executable functions
live only in modules. Put non-JSON request options inside those callbacks. Radar uses portable `query`, `date-range`,
or `selected` rules, not page-executed functions.

## Fields and metadata

- Source `title`, `icon`, `color`, and `category` describe the platform. Feed
  `metadata` describes the account, playlist, repository, topic, or collection.
  Source `baseUrl` completes only root-relative URLs after their final templates
  and extraction. Custom-loader return values stay literal; use `ctx.resolveUrl`.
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
- `info` preserves Feed-defined key order and accepts scalars, entities, entity
  arrays, or `{ value, text?, hidden? }`. Preserve `0`, `false`, and separate
  artists/authors. Identity comes from a namespaced ID or URL, never names or
  shared pictures. For extracted entities use
  `{ items: <JMESPath or CSS selector>, fields: { id?, name, icon?, url? } }`,
  bounded to 200 entries. JSON leaves may return complete entities directly.
- Every item needs a meaningful title and absolute stable URL. `publishedAt` is
  milliseconds. Keep stats/mark/content in their domain fields. Entity images
  stay with entities; covers use `content.thumbnail`, body media uses
  `content.pictures`.
- Model user choices as validated parameters. Share one Feed across variants
  with the same output shape. Radar suggestions must capture all meaningful
  URL and page state needed to create the configured Feed.
- Preserve upstream order. Use `metadata.type: "ranking"` for rankings;
  `sortByTimestamp` is for chronological normalization. Declare every network
  hostname and avoid metadata-only requests. Increase `version` when behavior
  or result shape must invalidate stored results.

Radar fills declared Feed parameters from same-name path captures. A path such
as `/:owner/:repo/issues` fills `owner` and `repo` directly. Use `patch.params`
for query values, renames, fallbacks and overrides.

Radar `match.query` lists query keys whose values must be nonblank. Repeated keys
use their final value. This checks required values, without matching specific
values such as `ctype=21`.

## Templates and snippets

JSON extraction uses bounded JMESPath; HTML uses CSS/traversal selectors.
Field `transform` accepts one operation or an ordered list and runs before
`template`. Use `loader.query` for query parameters: values are encoded once,
and empty/null values are omitted.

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

Snippet expansion recursively merges objects; arrays and other explicit values
replace earlier values. This applies to loaders too, without type-specific rules.
After expansion, JSON/HTML loaders require `fields.title` and
`fields.url`. Choose exactly one of `url`, `exec` and `request`. Unknown keys in
stats, mark, content, secrets, and request rules are rejected.

## Inspecting expansion

Use `client.actions.developer.inspectFeed({ feedId: "github:issues" })` to read a
registered Feed's expanded authoring configuration without running its loader.
For a supplied manifest, pass `{ sourceId, source, feedId }`, with the local Feed
key. The result includes `config`, `origins` and `omitted`; origins and actual
omissions use JSON Pointer paths. Origins name `snippets._`, a selected snippet,
or `feed`. Arrays have one origin. Callback references remain strings, and no
Source module, request or browser credential is evaluated. Supplied inspection
permits incomplete expanded configurations for diagnosis; run `sources:validate`
for full validation. Registered inspection requires an available authored Source.

## Test requests

```js
const response = await client.fetch.get("https://example.com/api/items", {
  headers: [["Accept", "application/json"]],
})
return { status: response.status, url: response.url, headers: [...response.headers], bodyPreview: (await response.text()).slice(0, 1000) }
```

Confirm content type, redirects, encoding and item shape with a minimal request.
`client.fetch` uses the selected browser's session. See
[SDK execution](sdk.md#execution) for ky options, HTTP defaults and scheduling.

For a feed URL, test the standard parser first:

```js
const result = await client.run({ feedId: "rss:feed", params: { url: "https://example.com/feed.xml" } })
return { execution: result.execution, sample: result.data.slice(0, 3) }
```

Registered Feeds use their stored Source secrets. Run in-memory previews through
local IPC or a desktop session. They accept
`{ sourceId, source, feedId, params?, debug?, useSourceSecrets? }`; `feedId` is
unqualified and `source` is an object, not a file path. Use
`useSourceSecrets: true` only when the preview should inherit stored secrets.
For `FEED_LOGIN_REQUIRED`, open `loginUrl` and rerun. Pass large numeric IDs as strings.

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
const result = await client.run({ feedId: "<source-id>:latest", params: { topic: "technology" } })
return { execution: result.execution, itemCount: result.data.length, sample: result.data.slice(0, 3) }
```

Check the complete result for meaningful titles/URLs, publication times, order,
ranking/list semantics, collection metadata, authors, stats, and media. Exercise
relative URLs, redirects, non-ASCII text, missing optional fields, and login
failures. Results must be non-empty and bounded to 50 items. Use
[`debug: true`](sdk.md#request-diagnostics) for bounded request
diagnostics; keep diagnostic probes out of delivered Source files.

If Radar is present, verify matching pages and state variants in the browser.
Report transport choice, runtime coverage, and any remaining browser/authentication
limits; keep credentials and transient session/debug data out of delivered files.
