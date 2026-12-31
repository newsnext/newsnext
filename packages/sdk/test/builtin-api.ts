import type { PluginMethods } from "@newsnext/sdk"
import type { ActionResult } from "@newsnext/sdk/actions"
import type { BrowserConnection, FeedDescriptor, FeedLoadResponse, FeedMetadata, FeedNetworkRule, LiveCardReadResult, LiveCardSummary, NewsItem, SourceDescriptor, WidgetCatalogEntry } from "@newsnext/sdk/models"
import type { WidgetActionContext, FeedConfig, HashAlgorithm, HtmlDocument, HtmlNode, SourceManifest } from "@newsnext/sdk/source"
import { createClient, definePlugin, NewsNextError } from "@newsnext/sdk"
import { actionContracts } from "@newsnext/sdk/actions"
import { createActionsClient } from "@newsnext/sdk/actions/client"
import { groupCount } from "@newsnext/sdk/analytics"
import { createFetch, HTTPError } from "@newsnext/sdk/fetch"
import { defineAction, Type } from "@newsnext/sdk/plugin"
import { createClientWithTransport, NewsNextClient as RuntimeClient } from "@newsnext/sdk/runtime"
import { firstJsonSchemaIssue, sourceManifestSchema } from "@newsnext/sdk/schemas"
import { hash, htmlToMarkdown, nanoid, normalizeWhitespace, parseCompactNumber, parseDate, parseHtml, parseRelativeDate, parseRss, stripHtml, uuid } from "@newsnext/sdk/source"
import { createClient as createWidgetClient, NewsNextClient as WidgetClient } from "@newsnext/sdk/widget"

const echo = defineAction({
  params: Type.Object({ text: Type.String(), upper: Type.Optional(Type.Boolean()) }),
  result: Type.String(),
  async run({ text, upper }, { signal }) {
    signal.throwIfAborted()
    return upper ? text.toUpperCase() : text
  },
})
const methods = {
  echo,
  ping: () => "pong",
  length: ({ value }: { value: string }) => value.length,
}
declare module "@newsnext/sdk" {
  interface PluginActions {
    myPlugin: PluginMethods<typeof methods>
  }
}
definePlugin({
  setup(ctx) {
    ctx.registerActions(methods)
  },
})
const { myPlugin } = createClient().plugins
const catalog = createClient()
const feeds: Promise<ActionResult<"feed.list">> = catalog.feed.list()
const sources: Promise<ActionResult<"source.list">> = catalog.source.list()
void sources.then(rows => rows[0]?.feedIds)
void catalog.board.list().then(rows => rows[0]?.cardIds)
// @ts-expect-error Parameter schemas are available on feed.get.
void feeds.then(rows => rows[0]?.params)
// @ts-expect-error Expanded placements are available on board.get.
void catalog.board.list().then(rows => rows[0]?.nowLayer)
const feedDescriptor: Promise<FeedDescriptor> = catalog.feed.get({ feedId: "demo:latest" })
const sourceDescriptor: Promise<SourceDescriptor> = catalog.source.get({ sourceId: "demo" })
const loadedFeed: Promise<FeedLoadResponse> = catalog.feed.load({ feedId: "demo:latest" })
const summaries: Promise<LiveCardSummary[]> = catalog.liveCard.readSummaries({ cardIds: ["card"] })
const collectedItem: Promise<NewsItem | undefined> = loadedFeed.then(load => load.content.items[0]?.value)
type LoadedItem = ActionResult<"feed.load">["content"]["items"][number]["value"]
const item: LoadedItem = { title: ["Example"], url: "/post", stats: { score: -1 } }
// @ts-expect-error Every collected item has a URL.
const missingUrl: LoadedItem = { title: ["Post"] }
// @ts-expect-error Plain-text titles are a loader input shorthand.
const inputTitle: LoadedItem = { title: "Post", url: "/post" }
// @ts-expect-error Only declared metrics are part of a NewsItem.
const extraStats: LoadedItem = { ...item, stats: { unknown: 1 } }
void [feeds, sources, feedDescriptor, sourceDescriptor, summaries, collectedItem, missingUrl, inputTitle, extraStats]
const echoed: Promise<string> = myPlugin.echo({ text: "hello" }, { timeoutMs: 500 })
const length: Promise<number> = myPlugin.length({ value: "hello" })
const exists: Promise<boolean> = createClient().help({ path: "plugins.myPlugin.echo" }).then(Boolean)
const ping: Promise<string> = myPlugin.ping()
void [echoed, length, exists, ping]
// @ts-expect-error The SDK infers parameters from the Action schema.
void myPlugin.echo({ text: false })
defineAction({
  params: Type.Object({}),
  result: Type.String(),
  // @ts-expect-error The handler must match the result schema.
  run: () => 42,
})

const params = { user: { type: "text", title: "User", default: "" } } as const
const feed: FeedConfig<typeof params> = { network: [], params, metadata: { title: "{{ feed.params.user }}" }, loader: { type: "custom", load: async (params, context) => {
  const user: string = params.user.toLowerCase()
  const json = await context.fetch("https://example.com/json").json<{ items: NewsItem[] }>()
  const html = parseHtml(await context.fetch("https://example.com/html").text())
  const markdown: string = htmlToMarkdown(html("article").html() ?? "", "https://example.com/")
  const rss = parseRss(new Uint8Array(await context.fetch("https://example.com/rss").arrayBuffer()))
  const combined: import("@newsnext/sdk/models").FeedLoaderOutput = { items: [...json.items, ...rss.items] }
  void [combined, markdown]
  const signal: AbortSignal = context.signal
  const token: string | undefined = context.secrets.accessToken
  context.secrets.accessToken = token ?? "refreshed-token"
  Object.assign(context.secrets, { refreshToken: "refresh-token" })
  delete context.secrets.refreshToken
  context.secrets.accessToken = undefined
  // @ts-expect-error Credentials are updated through the mutable record.
  context.updateSecrets({ accessToken: "retired-callback" })
  return { metadata: { title: user }, items: [{ title: user + signal.aborted, url: "https://example.com/item" }] }
} } }
const metadata: FeedMetadata = { title: ["Playlist"], id: "test:playlist:1", icon: "/cover" }
const song: NewsItem = { title: ["Song"], url: "/song", info: { artists: [{ id: "test:artist:1", name: "Alice" }, { name: "Bob" }], album: { name: "Album", icon: "/cover" }, price: { value: 0, text: "$0" }, available: false } }
const jsonFeed: FeedConfig = { network: [], metadata, loader: { type: "json", url: "https://example.com/playlist", items: "tracks", fields: { title: "name", url: "url", info: { artists: { items: "artists", fields: { name: "name", url: "url" } } } } } }
const source: SourceManifest = { baseUrl: "https://example.com/", title: "Test", color: "slate", feeds: [{ id: "feed", params, loader: { type: "custom", load: "./loaders.js#loadFeed" } }] }
const inheritedSource: SourceManifest = {
  title: "Inherited",
  color: "blue",
  snippets: { json: { loader: { type: "json", url: "https://example.com", fields: { title: "title" } } } },
  feeds: [{ use: ["json"], omit: ["loader.fields.publishedAt"], id: "latest", loader: { fields: { url: "url" } } }],
}
// @ts-expect-error Custom requests and fetch options are mutually exclusive.
const conflictingRequest: FeedConfig = { network: [], loader: { type: "json", fields: { title: "title", url: "url" }, request: async () => new Response(), fetchOptions: {} } }
const client = createClientWithTransport(async function* () {
  yield []
}, { timeoutMs: 1000 })
const hostClient = new RuntimeClient({}, async function* () {
  yield []
})
const importOpml: (input: { xml: string }) => Promise<{ id: string }> = client.board.importOpml
const loadCard: (input: { cardId: string }) => Promise<LiveCardReadResult> = client.liveCard.load
const placement = { liveWidgetId: "instance" }
const widgetSnapshot: ReturnType<typeof client.widget.readSnapshot> = client.liveWidget.readSnapshot(placement)
const refreshed: ReturnType<typeof client.widget.load> = client.liveWidget.load({ ...placement, trigger: "visible" })
void [widgetSnapshot, refreshed, client.liveWidget.load(placement)]
// @ts-expect-error A saved Widget derives parameters from its placement.
void client.liveWidget.load({ ...placement, params: {} })
// @ts-expect-error The scheduler owns background triggers.
void client.liveWidget.load({ ...placement, trigger: "schedule" })
// @ts-expect-error Snapshot reads require an instance ID.
void client.liveWidget.readSnapshot({ widgetId: "definition" })

const frame = createWidgetClient()
void frame.history.latest()
void frame.history.collected({ from: 0, to: new Date(), boardIds: ["tech"] }).then(page => page.observations[0]?.items)
void frame.history.changes({ from: 0, to: "2026-11-14" }).then(page => page.changes[0]?.moved)
// @ts-expect-error A collection window needs both bounds.
void client.history.collected({ from: 0 })
void frame.board.list()
void frame.liveCard.readSnapshot({ cardId: "card" })
void frame.widget.load({ params: { count: 3 } })
void frame.widget.readSnapshot()
// @ts-expect-error A frame cannot choose a different definition.
void frame.widget.load({ widgetId: "other" })
// @ts-expect-error The iframe bridge has no history stream.
void frame.history.export({ datasetId: "other" })
// @ts-expect-error A frame has no backend cache.
void frame.cache
// @ts-expect-error Raw daemon status includes host paths.
void frame.status()
// @ts-expect-error Test execution is a host capability.
void frame.feed.debug({ feedId: "test:feed" })
// @ts-expect-error Widget debugging is also host-only.
void frame.widget.debug({ widgetId: "test" })
// @ts-expect-error A frame cannot mutate the workspace.
void frame.board.create({ name: "test" })
// @ts-expect-error A frame cannot call Plugin Actions.
void frame.plugins.myPlugin.ping()
// @ts-expect-error Diagnostics are unavailable even though they are queries.
void frame.daemon.getLogs()
// @ts-expect-error The host owns placed data access.
void frame.liveWidget.readSnapshot(placement)
// @ts-expect-error A required built-in input cannot be omitted.
void client.liveCard.load()
// @ts-expect-error Built-in calls still require the declared fields.
void client.liveCard.load({ wrong: true })
// @ts-expect-error The frame cannot call arbitrary names.
void new WidgetClient().actions
void client.help().then(modules => modules.includes("history"))
void client.help({ path: "board" }).then(methods => methods?.map(method => method.name))
void client.help({ path: "history.latest" }).then(method => method?.returns.includes("items"))
void client.help({ path: "feed.load" }).then(method => method?.errors?.FEED_LOGIN_REQUIRED)
void client.help({ path: "board.list", schema: true }, { timeoutMs: 1000 }).then(method => method?.outputSchema)
void client.liveCard.list({ boardId: "one" })
void client.liveCard.configure({ cardId: "one", params: null })
void client.liveWidget.create({ boardId: "one", widgetId: "widget" })
const configDirectory: Promise<string> = client.status().then(status => status.paths.config)
declare const ctx: WidgetActionContext
void ctx.client.feed.load({ feedId: "test:feed" })
void ctx.client.feed.list()
// @ts-expect-error Widget callbacks cannot debug a Feed.
void ctx.client.feed.debug({ feedId: "test:feed" })
// @ts-expect-error A Widget callback cannot recursively load a Widget.
void ctx.client.widget.load({ widgetId: "example" })
// @ts-expect-error Widget callbacks cannot create boards.
void ctx.client.board.create({ name: "test" })
// @ts-expect-error Only trusted scripts have daemon status.
void ctx.client.status()
const commandResult: Promise<{ stdout: string, stderr: string, exitCode: number }> = ctx.exec("gh", ["api", "notifications"] as const)
void commandResult
// @ts-expect-error Commands take a literal argv of strings.
void ctx.exec("gh", [42])
void ctx.storage.get("key")
const fetchJson: Promise<{ title: string }> = ctx.fetch("https://example.com/items", { searchParams: { page: 1 } }).json<{ title: string }>()
const nativeFetch = ctx.fetch.extend({ fetch: globalThis.fetch })
const postJson: Promise<{ ok: boolean }> = nativeFetch("https://example.com/items", { method: "POST", json: { title: "News" } }).json<{ ok: boolean }>()
const sharedFetch = createFetch({ timeout: 1000, retry: 0 })
const generatedUuid: string = uuid()
const generatedId: string = nanoid(36)
const generatedHex: string = nanoid(32, "0123456789abcdef")
const digest: string = hash("newsnext", "MD5")
const algorithm: HashAlgorithm = "SHA-256"
const sha: string = hash("newsnext", algorithm)
const htmlDocument: HtmlDocument = parseHtml("<p>News</p>")
const htmlNodes: HtmlNode[] = htmlDocument("p").toArray()
const htmlText: string[] = htmlDocument("p").map((_, node) => htmlDocument(node).text()).get()
const htmlAttribute: string | undefined = htmlDocument("p").attr("title")
const relative: number | undefined = parseRelativeDate("昨天 16:30", "Asia/Shanghai", new Date())
const timestamp: number | undefined = parseDate("2026-01-02", { format: "yyyy-MM-dd", timezone: "UTC" })
const title: string = normalizeWhitespace(stripHtml("<i>Example</i> title"))
const views: number | undefined = parseCompactNumber(stripHtml("<b>1.5万</b>"))
const error = new NewsNextError("FEED_LOGIN_REQUIRED", "Sign in", { loginUrl: "https://example.com/login" })
const loginUrl: string | undefined = error.loginUrl
// @ts-expect-error Embedded clients do not accept subprocess configuration.
createClientWithTransport(async function* () {}, { command: ["newsnext"] })
const exportedModels = null as unknown as [BrowserConnection, WidgetCatalogEntry, NewsItem, FeedMetadata, FeedNetworkRule]
void client.feed.debug({ feedId: "example:feed" }).then(result => result.items)
void client.widget.debug({ widgetId: "/tmp/notes", params: { count: 3 }, cardIds: ["card"] }).then(result => result.fetches.length)
// @ts-expect-error Debugging takes a Widget definition, not a placement.
void client.widget.debug({ liveWidgetId: "notes" })
const draft = { feedId: "/tmp/github:issues" }
void client.feed.debug(draft).then(result => result.fetches.length)
// @ts-expect-error Feed previews read the Source from disk.
void client.feed.debug({ source, sourceId: "example", feedId: "feed" })
const inspection = client.feed.inspect({ feedId: "example:feed" })
const draftInspection = client.feed.inspect(draft)
// @ts-expect-error The Source path belongs in feedId.
client.feed.inspect({ sourcePath: "/tmp/github", feedId: "issues" })
void [inspection, draftInspection, feed, generatedUuid, generatedHex, generatedId, htmlNodes, htmlText, htmlAttribute, inheritedSource, conflictingRequest, metadata, song, jsonFeed, source, client, hostClient, loginUrl, exportedModels, createWidgetClient, actionContracts, createActionsClient, firstJsonSchemaIssue, sourceManifestSchema, parseHtml, digest, sha, relative, timestamp, title, views, importOpml, loadCard, configDirectory, groupCount, fetchJson, postJson, sharedFetch, HTTPError]

// @ts-expect-error SDK clients are always hosted by NewsNext.
createClient({ command: ["newsnext"] })
