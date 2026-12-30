import type { ActionDescriptor, ActionListOptions, PluginMethods } from "@newsnext/sdk"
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
    ctx.registerAction("alias", (input: { text: string }, context) => echo(input, context))
  },
})
const { myPlugin } = createClient().actions
const catalog = createClient().actions
const feeds: Promise<FeedDescriptor[]> = catalog.feed.list()
const sources: Promise<SourceDescriptor[]> = catalog.source.list()
const feedDescriptor: Promise<FeedDescriptor> = catalog.feed.get({ feedId: "demo:latest" })
const sourceDescriptor: Promise<SourceDescriptor> = catalog.source.get({ sourceId: "demo" })
const loadedFeed: Promise<FeedLoadResponse> = catalog.feed.load({ feedId: "demo:latest" })
const summaries: Promise<LiveCardSummary[]> = catalog.liveCard.readSummaries({ cardIds: ["card"] })
const collectedItem: Promise<NewsItem | undefined> = loadedFeed.then(load => load.result.items[0]?.value)
type LoadedItem = ActionResult<"feed.load">["result"]["items"][number]["value"]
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
const exists: Promise<boolean> = createClient().actions.has("myPlugin.echo")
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
const importOpml: (input: { xml: string }) => Promise<{ boardId: string }> = client.actions.board.importOpml
const loadCard: (input: { cardId: string }) => Promise<LiveCardReadResult> = client.actions.liveCard.load
const placement = { liveWidgetId: "instance" }
const widgetSnapshot: ReturnType<typeof client.widgets.readSnapshot> = client.actions.liveWidget.readSnapshot(placement)
const refreshed: ReturnType<typeof client.widgets.data> = client.actions.liveWidget.load({ ...placement, trigger: "visible" })
void [widgetSnapshot, refreshed, client.actions.liveWidget.load(placement)]
// @ts-expect-error A saved Widget derives parameters from its placement.
void client.actions.liveWidget.load({ ...placement, params: {} })
// @ts-expect-error The scheduler owns background triggers.
void client.actions.liveWidget.load({ ...placement, trigger: "schedule" })
// @ts-expect-error Snapshot reads require an instance ID.
void client.actions.liveWidget.readSnapshot({ widgetId: "definition" })

const frame = createWidgetClient()
void frame.history.latest()
void frame.actions.board.list()
void frame.actions.execute("board.list")
void frame.actions.liveCard.readSnapshot({ cardId: "card" })
void frame.widgets.data({ params: { count: 3 } })
void frame.widgets.readSnapshot()
// @ts-expect-error A frame cannot choose a different definition.
void frame.widgets.data({ widgetId: "other" })
// @ts-expect-error The iframe bridge has no history stream.
void frame.history.export({ datasetId: "other" })
// @ts-expect-error A frame has no backend cache.
void frame.cache
// @ts-expect-error Raw daemon status includes host paths.
void frame.status()
// @ts-expect-error Test execution is a host capability.
void frame.run({ feedId: "test:feed" })
// @ts-expect-error A frame cannot mutate the workspace.
void frame.actions.board.create({ name: "test" })
// @ts-expect-error A frame cannot call Plugin Actions.
void frame.actions.execute("myPlugin.ping")
// @ts-expect-error Diagnostics are unavailable even though they are queries.
void frame.actions.daemon.getLogs()
// @ts-expect-error The host owns placed data access.
void frame.actions.liveWidget.readSnapshot(placement)
// @ts-expect-error Name-based execution is subject to the same restrictions.
void new WidgetClient().actions.execute("liveWidget.load", placement)
// @ts-expect-error Name-based execution preserves the required input.
void frame.actions.execute("liveCard.readSnapshot")
const actionFilter: ActionListOptions = { prefix: "board.", timeoutMs: 1000 }
const boards: ReturnType<typeof client.actions.board.list> = client.actions.execute("board.list")
void boards
void client.actions.execute("myPlugin.echo", { text: "hello" })
// @ts-expect-error Action names require a namespace.
void client.actions.execute("echo")
// @ts-expect-error Built-in calls still require the declared fields.
void client.actions.execute("liveCard.load", { wrong: true })
// @ts-expect-error A required built-in input cannot be omitted.
void client.actions.execute("liveCard.load")
const filteredActions: Promise<ActionDescriptor[]> = client.actions.list(actionFilter)
const configDirectory: Promise<string> = client.status().then(status => status.paths.config)
declare const ctx: WidgetActionContext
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
const inspection = client.actions.developer.inspectFeed({ feedId: "example:feed" })
const suppliedInspection = client.actions.developer.inspectFeed({ sourceId: "example", source, feedId: "feed" })
// @ts-expect-error A supplied Source requires its sourceId.
client.actions.developer.inspectFeed({ source, feedId: "feed" })
void [inspection, suppliedInspection, feed, generatedUuid, generatedHex, generatedId, htmlNodes, htmlText, htmlAttribute, inheritedSource, conflictingRequest, metadata, song, jsonFeed, source, client, hostClient, loginUrl, exportedModels, createWidgetClient, actionContracts, createActionsClient, firstJsonSchemaIssue, sourceManifestSchema, parseHtml, digest, sha, relative, timestamp, title, views, importOpml, loadCard, filteredActions, configDirectory, groupCount, fetchJson, postJson, sharedFetch, HTTPError]

// @ts-expect-error SDK clients are always hosted by NewsNext.
createClient({ command: ["newsnext"] })
