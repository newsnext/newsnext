# Feed discovery, authoring, and testing

Use this workflow when creating or changing a NewsNext Feed. Create local
Sources by default in the app configuration's `sources/` directory
(`NEWSNEXT_SOURCES_PATH` when configured). Registry management is temporarily
disabled, and the app does not bundle Feed definitions.

## Start from the user's intent

Determine the stream the user actually wants: latest articles, a ranking, a topic, an account, a playlist, followed content, or another stable collection. Prefer streams whose membership follows an explicit user choice. Do not substitute an opaque personalized recommendation feed unless the user specifically requests it.

When the user supplies only a website or page URL, load the environment's browser-control skill and open that URL before proposing or writing a Feed. Reuse the user's signed-in browser state when relevant. Do not ask the user to identify an endpoint that can be discovered from the page.

In the browser:

1. Identify the page's content stream, meaningful variants, filters, pagination, item fields, canonical URLs, and whether sign-in is required.
2. Look for RSS, Atom, or JSON Feed links in visible navigation and document metadata such as `link[rel~="alternate"]`.
3. Inspect Fetch/XHR traffic while loading the page and changing relevant filters. Record stable request URLs, methods, minimal required headers or bodies, response shapes, and which UI state should become Feed parameters.
4. Inspect server-rendered HTML and stable semantic selectors if feeds and suitable public APIs are unavailable.
5. Consider authenticated or undocumented private APIs only after the earlier options are unsuitable.

If browser automation is unavailable, say which browser-only evidence could not be verified. Do not claim that a private endpoint, login flow, or client-rendered selector was tested from a plain HTTP response alone.

## Choose the transport in strict priority order

Evaluate candidates in this order and use the first one that can faithfully provide the requested stream:

1. **RSS, Atom, or JSON Feed.** Prefer a stable feed because it has a standard parser and minimal site coupling. Confirm that it contains useful item titles and URLs, represents the requested stream, and updates promptly enough for the use case. Use another transport when the feed is materially delayed. Do not create a site-specific generic forum Feed when an available `rss:feed` already covers the use case.
2. **Public structured API.** Prefer a stable JSON endpoint that does not depend on private account state, copied session tokens, or transient browser headers. Map it with a declarative JSON loader.
3. **HTML.** Use a declarative HTML loader when the meaningful items are present in fetched HTML and stable selectors can extract them. If the HTML contains a strict JSON data element, use a JSON loader with `embeddedJson: { select: "script#__NEXT_DATA__" }` (or the page's actual CSS selector); it parses the selected element once and reuses the usual JMESPath items and fields. This still fetches HTML, without an extra API request. Do not use HTML parsing for a client-rendered shell with no item data.
4. **Private API.** Use only when the requested stream requires the signed-in session or no earlier option is adequate. Minimize requests and rely on NewsNext's browser session, declared secrets, and bounded capabilities. Never hard-code cookies, access tokens, signatures, build IDs, or transient DevTools headers.

Record why each higher-priority option was unavailable or insufficient. This makes the chosen contract reviewable and prevents an accidental dependency on a fragile private endpoint.

Transport choice and source-file format are separate decisions. Prefer a JSON source file for declarative `rss`, `json`, and `html` loaders. Use JavaScript only when the Feed genuinely needs a custom loader, custom request callback, imported helper, browser API, computed configuration, request signing, token refresh, or response normalization that declarative fields cannot express. Read the authoritative [Feed manifest schema](schemas/source.json) and [parameter schema](schemas/params.json) for accepted JSON fields and constraints. The Source entry references focused modules: [Feed configuration](schemas/source/feed.json), [Loaders](schemas/source/loaders.json), [Fields](schemas/source/fields.json), [Metadata](schemas/source/metadata.json), [Radar](schemas/source/radar.json), [Request rules](schemas/source/request-rules.json), and [Transforms](schemas/source/transforms.json). Keep the schema directory together so relative references resolve.

JavaScript Sources use standard ESM with explicit relative file extensions (`./shared.js`). Copy a multi-file Source directory together with its helpers. Import shared HTML parsing (`parseHtml`) and relative-date parsing (`parseRelativeDate`) from `@newsnext/sdk/source`; these helpers are available in the daemon Feed runtime. Local modules also expose `fieldTransforms` and `FeedLoginRequiredError` from `@newsnext/sdk/source`; configuration resolution, standard loaders, and result normalization belong to the daemon. Source configuration must be JSON-serializable except for `loader.load` and `loader.request` functions, including defaults. Put request hooks and non-JSON request options inside a custom `request` or `load` callback. Radar page parameters use portable `query`, `date-range`, or `selected` rules from the Feed schema rather than page-executed functions.

## Reference existing Feeds first

Before writing a new source, inspect the daemon configuration's `sources/` directory.
Paths below are relative to that configuration root. Select the closest existing Feed by
transport, parameter shape, metadata, and discovery behavior. Prefer JSON examples:

- RSS: `sources/rss.json`
- Public JSON API: `sources/36kr.json` or `sources/netease-music.json`
- HTML: `sources/hackernews.json`, `sources/github.json`, or `sources/telegram.json`
- Authenticated custom API, only when required: `sources/x/index.js`, `sources/jike/index.js`, or the relevant nested JavaScript source

Reuse established shapes and field semantics; do not copy source-specific selectors, tokens, headers, or workarounds. Search for a closer example when the repository has evolved beyond this list.

## Implement the smallest declarative Feed

For a new declarative Source, create `sources/<source-id>.json`. For
JavaScript, use `sources/<source-id>.js`, `.mjs`, or
`sources/<source-id>/index.js` / `index.mjs` with imported helpers. Changes
reload automatically. A Source and all its Feeds use one format. Local
Sources take priority over plugin Sources as a whole; choose
a distinct Source ID unless replacing an existing Source is intended.
The daemon discovers Sources directly from its configuration's `sources/` directory;
validate changes with `bun run sources:validate <source-directory>` from the app root.

Keep the configuration focused:

- Set source `title`, `color`, and a matching `category`; set `baseUrl` when URLs share a stable base.
- Source `title/icon/color` describe the platform. The Feed, Radar patch and loader output use `metadata: { title?, id?, icon?, url?, description?, type?, info? }` for the actual account, playlist, repository, topic or feed. Shared Feed metadata string leaves may interpolate `scope.params` and `source.vars`; put parameter-only title segments and canonical URLs there once. Fixed defaults must hold for every parameter value. Radar metadata reads the page, and loader metadata reads the response; do not repeat shared defaults in either place. Shared defaults are resolved for previews and loaded snapshots and are never copied into Radar `initialMetadata`. Do not concatenate entity identity into a title or infer the collection from the first item/repost author. A variant such as Latest or Issues is a separate text segment in `metadata.title`; do not declare `metadata.name` or `metadata.label`.
- Model user choices as validated parameters. Prefer one parameterized Feed over duplicated variants when their loader and output shape are shared.
- Add Radar rules when a page URL or page state can fully configure a Feed. A suggestion must capture all meaningful state already expressed by the page.
- For JSON loaders, use bounded JMESPath expressions for selection, fallbacks, and array projection/join. For HTML loaders, use stable CSS selectors and ordered fallbacks.
- Use `loader.query` for query parameters (values are encoded once; empty/null values are omitted), and field `transform` for text, number, date, and regex conversions. A transform can be one operation or an ordered array; it runs before `template`. Templates support path/literal interpolation, `??`/`||` fallback, and one trailing `url_path` or `url_query` encoder; `{% ... %}` tags are rejected. Use JavaScript for conditional logic.
- Templates produce strings except in `loader.fetchOptions.json`: a whole-expression value preserves its JSON type; mixed text stays a string. `??` replaces only missing/null values and preserves empty text, `false`, `0`, and empty arrays. `||` replaces falsy values, including empty text, `false`, `0`, and `NaN`; both operators short-circuit and return the chosen value. Each expression can chain one operator kind; mixing `??` and `||` or using parentheses is unsupported. Missing inputs render as empty text and preserve surrounding text. Optional query values are omitted naturally; empty request URLs and complete JSON bodies are checked at the request boundary.
- Supplementary `info` keys belong to the Feed and establish display order, not semantic identity. Entries are plain scalars; entities `{ id?, name, icon?, url? }`; arrays of entities; or formatted scalars `{ value, text?, hidden? }`. Preserve multiple artists/authors separately. Give IDs a platform/entity namespace. Retain `0` and `false`; hidden formatted values remain available for analysis. No author-specific display branches or detached annotations.
- JSON/HTML leaves keep their ordinary extraction syntax. For multiple entities use `info.<key>: { items: <JMESPath or selector>, fields: { id?, name, icon?, url? } }`; fields resolve against each selected entity, bounded to 200 entries. A JSON leaf may also return complete entities/arrays directly. Use a template only for literals/composition. Formatting belongs beside its raw value, including number_format for percent formatting.
- The view reserves its header and allocates remaining whole entities/values once. Explicit ID, or URL without ID, establishes equality; equal names and shared images never do. A loaded entity image replaces only its own annotation label; loading/failed images retain text. Detail allocation is independent and uses Feed relationship order. Personal LiveCard patch.metadata overrides remain separate from automatic collection facts; initialMetadata stores the collection first discovered by Radar.
- LiveCard and item titles use ordered `(string | FeedEntity)[]` segments. A single plain-text title may be written as `title: "Hottest"` in Source metadata or custom-loader input; it is normalized to `["Hottest"]` before descriptors and collected results are exposed. Use arrays for multiple segments, and plain strings for text-only segments rather than wrapping them in `{ name: "Hottest" }`. Keep collection `id/url/icon` in metadata once; use a plain title when those same facts already describe the collection. Use title entities only for distinct or additional entity facts. A title entity uses the same `{ id?, name, icon?, url? }` structure as `info`; do not wrap it in a separate text-part object. JSON/HTML `fields.title` accepts an array of extraction leaves and entity field groups, for example `[{ name: "package.name", url: "package.url" }, "headline"]`. A single extraction leaf and plain-text custom-loader input remain collection shorthands and normalize to one title segment. Feed `metadata.title` declares the automatic LiveCard title with the same segment structure; if absent, the UI falls back to the Source platform title. Loader/Radar `metadata.title` supports the same extraction syntax as item titles. Keep base titles and filter labels in separate segments, such as `["排行榜", label === "全部" ? "" : label]`; empty segments are omitted during normalization. Do not concatenate a filter into the title or use a one-element `filter().join()` expression. Array order determines reading order only. Personal `patch.metadata.title` overrides use arrays such as `["My feed"]`; collection identity remains in automatic metadata and still participates in card-view deduplication. Use `feedText(title)` for search, copying and other plain-text consumers.
- Every item must produce a non-empty title array and url. Use milliseconds for publishedAt. Stats, mark and content retain domain fields. Entity pictures stay beside their entity; independent covers use content.thumbnail and body media uses content.pictures. Never copy an album cover into body pictures just to make it visible.
- Preserve meaningful upstream order. Use `metadata.type: "ranking"` for ranked results and `sortByTimestamp` only when chronological groups need normalization.
- Declare every possible network hostname. Keep request options minimal and never add a request solely to enrich metadata.
- Increase `version` only when a behavioral or result-shape change must invalidate stored results.

Runnable source examples live at `references/examples/`: `rss-source`
(minimal RSS feed), `json-source` (JSON API with a `number` parameter,
JMESPath fields, and structured query parameters), and `html-source` (HTML
scraping with CSS selectors and ranking metadata). Copy the closest example to
the local `sources/<source-id>.json`, substitute a real stream, and run it after
every meaningful change with the script under **Validate Feeds**.

`context.fetch` uses the browser selected in Settings → Connections. Radar reads
the issuing browser's page, while previews and card collection use the selected browser.
If that browser disconnects, a remaining connected browser becomes the fallback.
An execution already using the old connection is canceled rather than mixing browsers.
Feed definitions do not choose browser environments; the application selection is authoritative.
For special transports, a local JavaScript Feed can replace the context client
with one backed by the module host's native `fetch`, as shown below.

Use JavaScript custom loaders as a last resort. Use `context.fetch` for browser requests and declare network and cookie capabilities. Local callbacks may also request directly from the module host as shown below. Propagate cancellation, return `{ items, metadata? }`, and normalize multiple response shapes through shared helpers. Collect required website values through declared cookie or local-storage secrets; do not expose or commit actual secret values.

## Investigate requests

Use `client.fetch` to verify the feed, API, or HTML request through a connected
browser:

```sh
newsnext eval '
const response = await client.fetch({
  url: "https://jsonplaceholder.typicode.com/posts/1",
  headers: [["Accept", "application/json"]]
})
return {
  status: response.status,
  url: response.url,
  contentType: response.headers.find(([name]) => name.toLowerCase() === "content-type")?.[1] ?? null,
  bodyPreview: response.body.slice(0, 1000)
}
'
```

Use the response to confirm status, content type, redirects, encoding, and the
item shape. Begin with the minimum request and add demonstrated requirements.
`client.fetch` uses the connected browser's cookies. Verify Feed parameters,
capabilities, secrets, and result normalization with `client.run`.

For a feed candidate, test the standard parser before building a dedicated source:

```sh
newsnext eval '
const result = await client.run({
  feedId: "rss:feed",
  params: { url: "https://news.ycombinator.com/rss" }
})
return { execution: result.execution, sample: result.data.slice(0, 3) }
'
```

## Validate Feeds

Run its registered Feed ID after every meaningful change. Select a source ID when
the source defines more than one and exercise representative non-default
parameter values:

```sh
newsnext eval '
const result = await client.run({
  feedId: "<source-id>:latest",
  params: { topic: "technology" }
})
return { execution: result.execution, itemCount: result.data.length, sample: result.data.slice(0, 3) }
'
```

Local JSON and JavaScript use this same validation path; no registry build is
needed. Source helper functions run on Bun; `md5(text)` returns its hexadecimal digest synchronously using Bun's native implementation. JavaScript loads directly as ESM in the Bun 1.4.4+ module host, while `ctx.fetch` uses
the selected browser and `ctx.updateSecrets` updates its browser-scoped secret store.
Local JavaScript callbacks may opt into host-side networking per request:

```js
// Run ky locally, keeping the context's execution signal, retries, and timeout.
const localFetch = ctx.fetch.extend({ fetch: globalThis.fetch })
const data = await localFetch.get(url).json()

// Or use the runtime's native fetch and pass cancellation explicitly.
const response = await globalThis.fetch(url, { signal: ctx.signal })
```

Host-side requests use the daemon runtime's network environment. They do not use
browser cookies or extension request rules. Keep `ctx.fetch` for requests that need browser login state.
An independently imported ky client also runs locally; bind `ctx.signal` to it.
This choice applies to local JavaScript callbacks; declarative loaders and
Feed pipelines execute in the daemon. `window`, `document`, and
extension APIs are unavailable in the local worker.
Registered Feeds use their Source's stored secrets automatically.
For a temporary JSON preview, pass `sourceId`, `source`, and an unqualified
`feedId` to `client.run`; `useSourceSecrets: true` opts that preview into the
stored Source secrets. File imports in `eval` need absolute paths.

If a run requires authentication, open its login URL and rerun the script.
Pass large numeric identifiers as strings in `params` to preserve every digit.

Set `debug: true` in `client.run` while diagnosing requests; its
`fetches` can contain sensitive headers and response bodies.

Check the complete result, not just the exit status:

- The result is non-empty and contains no more than 50 items.
- Every item has a meaningful title and an absolute, stable URL.
- Timestamps, ordering, ranking/list semantics, authors, stats, images, and content match the page.
- Dynamic collection information describes the selected account, channel, topic, or feed without an extra metadata-only request.
- Default and representative parameter combinations select the intended stream.
- Relative URLs, redirects, non-ASCII text, missing optional fields, and authentication failures behave cleanly.
- Debug fetches use only declared hosts and the minimum number of requests.

If Radar is present, revisit every matching page and meaningful URL or in-page state with the browser skill. Confirm the suggestion captures all parameters and metadata needed to create the configured Feed without follow-up editing.

## Finish repository verification

After live behavior is correct, run the applicable syntax/type checks and diff
hygiene checks. For configured Sources, run the app's Feed validation
and follow its `AGENTS.md`. Then:

1. Confirm no credentials, session identifiers, transient request headers, or debug response data entered the diff.
2. Report the chosen transport, the existing Feed used as a model, live
   `client.fetch` / `client.run` coverage, and remaining browser or
   authentication constraints.

## Defaults and validation

Objects inherit missing keys; arrays replace inherited arrays. Explicit `null`
values in `vars` replace inherited values. Same-type loaders inherit missing
fields. Changing a declared default loader type replaces the entire loader,
including its URL, fields and request options; untyped defaults remain shared.

JSON/HTML loaders require `fields.title` and `fields.url` after defaults merge.
JSON fields use JMESPath options; HTML fields use CSS/traversal options. Unknown
keys in stats, mark, content, secrets and request rules are rejected. Use either
`request` or `fetchOptions`, never both. Validate through `sources:validate`: the
portable JSON Schema validates partial definitions, while the engine also checks
the complete loader after inheritance.
