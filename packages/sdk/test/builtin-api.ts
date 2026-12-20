import type { ActionDescriptor, ActionListOptions, ActionContext } from "@newsnext/sdk"
import type { BrowserConnection, FeedMetadata, FeedNetworkRule, LiveCardReadResult, NewsItem, WidgetCatalogEntry } from "@newsnext/sdk/models"
import type { FeedConfig, HashAlgorithm, HtmlDocument, HtmlNode, SourceManifest } from "@newsnext/sdk/source"
import { createClient, NewsNextError } from "@newsnext/sdk"
import { actionContracts } from "@newsnext/sdk/actions"
import { createActionsClient } from "@newsnext/sdk/actions/client"
import { groupCount } from "@newsnext/sdk/analytics"
import { createFetch, HTTPError } from "@newsnext/sdk/fetch"
import { createClientWithTransport, NewsNextClient as RuntimeClient } from "@newsnext/sdk/runtime"
import { firstJsonSchemaIssue, sourceManifestSchema } from "@newsnext/sdk/schemas"
import { hash, htmlToMarkdown, nanoid, normalizeWhitespace, parseCompactNumber, parseDate, parseHtml, parseRelativeDate, parseRss, stripHtml, uuid } from "@newsnext/sdk/source"
import { createClient as createWidgetClient } from "@newsnext/sdk/widget"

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
const loadCard: (input: { cardId: string }) => Promise<LiveCardReadResult> = client.liveCards.data
const actionFilter: ActionListOptions = { prefix: "board.", origin: "builtin", timeoutMs: 1000 }
const boards: ReturnType<typeof client.actions.board.list> = client.actions.execute("board.list")
void boards
void client.actions.execute("echo")
void client.actions.execute("sample.echo", { value: 42 }, { timeoutMs: 1000 })
// @ts-expect-error Built-in calls still require the declared fields.
void client.actions.execute("liveCard.load", { wrong: true })
// @ts-expect-error A required built-in input cannot be omitted.
void client.actions.execute("liveCard.load")
const filteredActions: Promise<ActionDescriptor[]> = client.actions.list(actionFilter)
const configDirectory: Promise<string> = client.status().then(status => status.paths.config)
declare const ctx: ActionContext
const commandResult: Promise<{ stdout: string, stderr: string, exitCode: number }> = ctx.exec("gh", ["api", "notifications"] as const)
void commandResult
// @ts-expect-error Commands take a literal argv of strings.
void ctx.exec("gh", [42])
// @ts-expect-error Script Actions receive data from the caller.
void ctx.client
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
