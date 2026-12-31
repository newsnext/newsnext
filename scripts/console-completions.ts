import type { Schema } from "@newsnext/sdk/internal/help"
import type { NewsNextClient } from "@newsnext/sdk"
import type { ActionInput, ActionName } from "@newsnext/sdk/actions"
import { rpcInputSchemas } from "@newsnext/internal-contracts/rpc"
import { argumentsHint, exampleInput, resultHint } from "@newsnext/sdk/internal/help"
import { actionContracts } from "@newsnext/sdk/actions"

type Paths<T> = { [K in keyof T & string]: T[K] extends (...args: never[]) => unknown ? K : `${K}.${keyof T[K] & string}` }[keyof T & string]
type Helper = Exclude<Paths<Omit<NewsNextClient, "plugins">>, ActionName>

// Describe SDK values before transport conversion. These schemas are for help
// and completion only. RPC validation still runs once against the wire schema.
function historyInput(schema: Schema, omit: string[] = []) {
  const properties = { ...schema.properties }
  for (const key of omit) delete properties[key]
  const required = schema.required?.filter(key => !omit.includes(key))
  for (const key of ["from", "to", "before", "after", "observedAt", "cursor"]) {
    const field = properties[key] as Schema | undefined
    if (field?.type === "integer") {
      properties[key] = {
        anyOf: [field, { type: "string" }],
        description: "Unix milliseconds, YYYY-MM-DD (UTC), or RFC 3339 with a timezone. JavaScript Date is also accepted.",
      }
    }
  }
  return { ...schema, properties, required: required?.length ? required : undefined }
}
function datasetInput(type: string, ...omit: string[]) {
  const schema = rpcInputSchemas["history.query"].anyOf.find(item => item.properties.type.const === type)!
  return historyInput(schema, ["type", ...omit])
}
const cache = rpcInputSchemas["cache.getMany"]
const compute = {
  ...cache,
  properties: {
    ...cache.properties,
    compute: { description: "JavaScript callback (missingKeys) => Promise<Record<string, JSON>>. Runs locally." },
    ttlMs: rpcInputSchemas["cache.putMany"].properties.ttlMs,
  },
  required: [...cache.required, "compute"],
}
const search = rpcInputSchemas["history.search"]
const searchPage = "{ items: { cardId, feedId, metadata, value }[], hasMore, nextCursor? }"
const dataset = "{ id, feedId, feedVersion, sourceId, cardIds?, historyScopeId, params, lastObservedAt, observationCount }"
const observed = "observedAt, feedVersion, kind, metadata?"
const items = "items: { position, identity, value }[]"
const changes = "beforeObservedAt, afterObservedAt, added, missing, moved, updated"
const stream = "datasetId, cardIds, feedId, feedVersion"
const completeness = "completeness: { complete, warnings }"

const helpers = {
  "help": [rpcInputSchemas.help, "List modules or methods. An exact path returns a signature, result shape, example and relevant error codes. Set schema to true for available schemas.", "{ path: \"liveCard.load\" }", "string[] | { name, kind, description }[] | { name, kind, description, signature, returns, example, errors?, inputSchema?, outputSchema? } | null"],
  "status": [rpcInputSchemas.status, "Read daemon status, paths and browser connections.", "", "{ daemonVersion, protocolVersion, pid, startedAt, webUrl, paths: { config, database, sources, widgets, plugins, logs }, sourceCount, browsers, defaultBrowserConnectionId }"],
  "cache.getMany": [cache, "Read cached entries by namespace and key.", "{ namespace: \"example\", keys: [\"item\"] }", "Record<string, { value, createdAt, expiresAt }>"],
  "cache.putMany": [rpcInputSchemas["cache.putMany"], "Store entries with an optional ttlMs.", "{ namespace: \"example\", entries: [{ key: \"item\", value: 1 }] }", "{ stored }"],
  "cache.getOrComputeMany": [compute, "Compute and cache only missing keys.", "{ namespace: \"example\", keys: [\"item\"], compute: async keys => Object.fromEntries(keys.map(key => [key, 1])) }", "Record<string, JSON>", "cache.putMany"],
  "history.latest": [historyInput(search, ["searchIn"]), "Read recent retained items, optionally filtering titles. Time bounds use publication time.", "{ limit: 20 }", searchPage, "history.search"],
  "history.search": [historyInput({ ...search, required: ["keyword"] }), "Search by keyword in title or fullText. Time bounds use publication time.", "{ keyword: \"news\", limit: 20 }", searchPage],
  "history.collected": [historyInput(rpcInputSchemas["history.collected"]), "Read full observations by collection time, newest first, including repeats and undated items. Limit counts observations (default 10, max 50).", "{ from: Date.now() - 3600000, to: Date.now() }", `{ observations: { ${stream}, observedAt, kind, metadata?, ${items} }[], hasMore, nextCursor? }`],
  "history.changes": [historyInput(rpcInputSchemas["history.changes"]), "Compare the first and last observations per dataset within the collection window. Skips datasets with fewer than two. Limit counts datasets (default 10, max 50).", "{ from: Date.now() - 3600000, to: Date.now() }", `{ changes: { ${stream}, ${changes} }[], hasMore, nextCursor? }`],
  "history.datasetPage": [datasetInput("datasets"), "Read one page of datasets. Filter by cardIds, from, to, feedId, sourceId, historyScopeId or feedVersion.", "{ limit: 10 }", `{ datasets: ${dataset}[], hasMore, nextCursor? }`, "history.query"],
  "history.datasets": [datasetInput("datasets", "cursor", "limit"), "Find all datasets observed between from and to. Pass cardIds to include matching cardIds on each dataset.", "{ cardIds: [\"<cardId>\"] }", `${dataset}[]`, "history.query"],
  "history.observations": [datasetInput("observations"), "Page through collection times and item counts for a dataset.", "{ datasetId: \"<datasetId>\", limit: 10 }", `{ ${completeness}, dataset?, observations: { ${observed}, itemCount }[], hasMore, nextCursor? }`, "history.query"],
  "history.get": [datasetInput("get"), "Read one full observation at an exact collection time.", "{ datasetId: \"<datasetId>\", observedAt: 1700000000000 }", `{ ${completeness}, dataset?, observation?: { ${observed}, ${items} } }`, "history.query"],
  "history.compare": [datasetInput("compare"), "Compare two observation timestamps in one dataset.", "{ datasetId: \"<datasetId>\", before: 1700000000000, after: 1700003600000 }", `{ ${completeness}, dataset?, diff?: { ${changes} } }`, "history.query"],
  "history.export": [datasetInput("observations", "cursor", "limit"), "Stream observations in ascending collection time. Use for await, optionally with from and to.", "{ datasetId: \"<datasetId>\" }", `AsyncGenerator<{ ${observed}, ${items} }>`],
} satisfies Record<Helper, [Schema, string, string, string, string?]>

// Use real shapes for edits and whole-Board operations. For simple lookups
// the required input keys already describe the placeholders.
const examples: { [K in ActionName]?: ActionInput<K> } = {
  "board.delete": { boardId: "<boardId>", targetBoardId: "<targetBoardId>" },
  "board.update": { boardId: "<boardId>", color: "blue" },
  "liveCard.configure": { cardId: "<cardId>", params: { limit: 10 } },
  "liveCard.readSummaries": { cardIds: ["<cardId>"] },
  "liveCard.reorder": { boardId: "<boardId>", cardId: "<cardId>", beforeId: null },
  "liveCard.setOrder": { boardId: "<boardId>", cardIds: ["<cardId>"] },
  "liveWidget.configure": { liveWidgetId: "<liveWidgetId>", metadata: { title: "News" } },
  "liveWidget.reorder": { boardId: "<boardId>", liveWidgetId: "<liveWidgetId>", beforeId: null },
  "liveWidget.resize": { boardId: "<boardId>", liveWidgetId: "<liveWidgetId>", width: 4 },
  "liveWidget.setLayouts": { boardId: "<boardId>", liveWidgets: [{ liveWidgetId: "<liveWidgetId>", width: 4 }] },
}
// Only include errors that change how a caller should use this method.
const board = { BOARD_NOT_FOUND: "Resolve the Board ID with board.list()." }
const card = { LIVE_CARD_NOT_FOUND: "Resolve the card ID with liveCard.list()." }
const placement = { LIVE_WIDGET_NOT_FOUND: "Resolve the placement ID with liveWidget.list()." }
const feed = { FEED_NOT_FOUND: "Check the qualified Feed ID with feed.list()." }
const widget = { WIDGET_NOT_FOUND: "Check the installed definition with widget.list()." }
const login = { FEED_LOGIN_REQUIRED: "Ask the user to sign in at error.loginUrl before retrying." }
const preview = { FORBIDDEN: "Drafts in eval cannot use commands, secrets or direct HTTP." }
const refresh = { WIDGET_REFRESH_FAILED: "Background refresh failed without a saved result. Try a manual load." }
const history = { INVALID_PARAMS: "Check Board and card IDs. Use nextCursor with the same filters." }
const cacheWrite = { DATABASE_READ_ONLY: "The cache is read-only. Use cache.getMany() for reads." }

const errors: Partial<Record<ActionName | Helper, Record<string, string>>> = {
  "cache.putMany": cacheWrite,
  "cache.getOrComputeMany": cacheWrite,
  "history.export": { DATASET_NOT_FOUND: "Resolve datasetId with history.datasetPage().", INVALID_PARAMS: "Pass datasetId and optional from and to. For paged timestamps use history.observations()." },
  "history.latest": { INVALID_PARAMS: "Use history.search() for searchIn. Pass nextCursor unchanged with the same filters." },
  "history.search": { INVALID_PARAMS: "Provide a non-empty keyword or use history.latest() without one." },
  "history.collected": history,
  "history.changes": history,
  "history.datasetPage": { INVALID_PARAMS: "Check cardIds and use the previous page's nextCursor." },
  "history.datasets": { INVALID_PARAMS: "Resolve cardIds with liveCard.list(). For limit or cursor use history.datasetPage()." },
  "board.get": board,
  "board.create": feed,
  "board.update": board,
  "board.delete": { ...board, INVALID_PARAMS: "Keep at least one Board. Transfer to a different Board or explicitly delete its contents." },
  "board.importOpml": { INVALID_PARAMS: "Provide OPML with RSS subscriptions using xmlUrl." },
  "source.get": { SOURCE_NOT_FOUND: "Resolve the Source ID with source.list()." },
  "feed.get": feed,
  "feed.inspect": feed,
  "feed.load": { ...feed, ...login, INVALID_PARAMS: "Check the Feed's params with feed.get({ feedId })." },
  "feed.debug": { ...feed, ...login, ...preview },
  "liveCard.list": board,
  "liveCard.get": card,
  "liveCard.create": { ...board, ...feed },
  "liveCard.configure": card,
  "liveCard.move": { ...board, ...card },
  "liveCard.delete": card,
  "liveCard.reorder": board,
  "liveCard.setOrder": { ...board, INVALID_PARAMS: "Include every current card ID exactly once." },
  "liveCard.load": { ...card, ...login, ABORTED: "Read the current card and check its settings before retrying." },
  "liveCard.readSnapshot": card,
  "widget.load": widget,
  "widget.readSnapshot": { ...widget, ...refresh },
  "widget.debug": { ...widget, ...preview },
  "liveWidget.list": board,
  "liveWidget.get": placement,
  "liveWidget.create": { ...board, ...widget, INVALID_PARAMS: "Choose a Widget with a view." },
  "liveWidget.configure": placement,
  "liveWidget.move": { ...board, ...placement },
  "liveWidget.delete": placement,
  "liveWidget.reorder": board,
  "liveWidget.resize": board,
  "liveWidget.setLayouts": { ...board, INVALID_PARAMS: "Include every current placement ID exactly once." },
  "liveWidget.load": { ...placement, ...widget },
  "liveWidget.readSnapshot": { ...placement, ...widget, ...refresh },
}

export const sdkMethods = [
  ...Object.entries(helpers).map(([name, [inputSchema, description, example, result, rpc]]) =>
    ({
      name,
      args: argumentsHint(inputSchema),
      inputSchema,
      errors: errors[name as Helper],
      description,
      example,
      result,
      rpc: rpc ?? name,
      kind: name.startsWith("cache.") && name !== "cache.getMany" ? "mutation" : "query",
    })),
  ...Object.values(actionContracts).map(({ name, kind, description, params, result }) => ({
    name,
    kind,
    description,
    inputSchema: params,
    outputSchema: result,
    errors: errors[name],
    args: argumentsHint(params as Schema),
    viewArgs: name === "widget.load" || name === "widget.readSnapshot" ? argumentsHint(params, ["widgetId"]) : undefined,
    example: examples[name] ? JSON.stringify(examples[name]) : exampleInput(params as Schema),
    result: resultHint(result as Schema),
  })),
]

export function consoleCompletionsGo(): string {
  const rows = sdkMethods.map(({ name, args }) => `{${JSON.stringify(name)}, ${JSON.stringify(args)}},`)
  return `// Code generated from the SDK console catalog. DO NOT EDIT.
package app

var consoleMethods = [...]struct{ path, hint string }{
${rows.join("\n")}
}
`
}
