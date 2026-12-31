import type { NewsNextClient } from "@newsnext/sdk"
import type { ActionInput, ActionName } from "@newsnext/sdk/actions"
import { rpcInputSchemas } from "@newsnext/internal-contracts/rpc"
import { actionContracts } from "@newsnext/sdk/actions"

type Paths<T> = { [K in keyof T & string]: T[K] extends (...args: never[]) => unknown ? K : `${K}.${keyof T[K] & string}` }[keyof T & string]
type Helper = Exclude<Paths<Omit<NewsNextClient, "plugins">>, ActionName>

// SDK helpers share the RPC fields, excluding host bindings and internal selectors.
function historyArgs(type: string, ...omit: string[]) {
  const schema = rpcInputSchemas["history.query"].anyOf.find(item => item.properties.type.const === type)!
  return argumentsHint(schema, ["type", ...omit])
}
const search = rpcInputSchemas["history.search"].properties
const searchPage = "{ items, hasMore, nextCursor? }"

const helpers = {
  "help": [argumentsHint(rpcInputSchemas.help), "List modules or methods. Pass a path for a signature and example. Set schema to true for available schemas.", "{ path: \"liveCard.load\" }", "MethodHelp or list or null"],
  "status": ["", "Read daemon status, paths and browser connections.", "", "Status"],
  "cache.getMany": [argumentsHint(rpcInputSchemas["cache.getMany"]), "Read cached entries by namespace and key.", "{ namespace: \"example\", keys: [\"item\"] }", "Record<string, CacheEntry>"],
  "cache.putMany": [argumentsHint(rpcInputSchemas["cache.putMany"]), "Store entries with an optional ttlMs.", "{ namespace: \"example\", entries: [{ key: \"item\", value: 1 }] }", "{ stored }"],
  "cache.getOrComputeMany": ["{ namespace, keys, compute, ttlMs? }", "Compute and cache only missing keys.", "{ namespace: \"example\", keys: [\"item\"], compute: async keys => Object.fromEntries(keys.map(key => [key, 1])) }", "Record<string, JSON>", "cache.putMany"],
  "history.latest": [argumentsHint(rpcInputSchemas["history.search"], ["searchIn"]), "Read recent retained items, optionally filtering titles. Time bounds use publication time.", "{ limit: 20 }", searchPage, "history.search"],
  "history.search": [argumentsHint({ properties: search, required: ["keyword"] }), "Search retained items by keyword. Set searchIn to title or fullText.", "{ keyword: \"news\", limit: 20 }", searchPage],
  "history.datasetPage": [historyArgs("datasets"), "Read one page of datasets. Filter by cardIds, from, to, feedId, sourceId, historyScopeId or feedVersion.", "{ limit: 10 }", "{ datasets, hasMore, nextCursor? }", "history.query"],
  "history.datasets": [historyArgs("datasets", "cursor", "limit"), "Find all datasets observed between from and to. Pass cardIds to include matching cardIds on each dataset.", "{ cardIds: [\"<cardId>\"] }", "Dataset[]", "history.query"],
  "history.observations": [historyArgs("observations"), "Page through collection times and item counts for a dataset.", "{ datasetId: \"<datasetId>\", limit: 10 }", "ObservationPage", "history.query"],
  "history.get": [historyArgs("get"), "Read one full observation at an exact collection time.", "{ datasetId: \"<datasetId>\", observedAt: 1700000000000 }", "ObservationResult", "history.query"],
  "history.compare": [historyArgs("compare"), "Compare two observation timestamps in one dataset.", "{ datasetId: \"<datasetId>\", before: 1700000000000, after: 1700003600000 }", "Comparison", "history.query"],
  "history.export": [historyArgs("observations", "cursor", "limit"), "Stream observations in ascending collection time. Use for await, optionally with from and to.", "{ datasetId: \"<datasetId>\" }", "AsyncGenerator<Observation>"],
} satisfies Record<Helper, [string, string, string, string, string?]>

interface Schema { type?: string, properties?: Record<string, unknown>, required?: string[], anyOf?: Schema[], items?: Schema }
function argumentsHint(schema: Schema, omit: string[] = []): string {
  if (schema.anyOf) return schema.anyOf.map(item => argumentsHint(item, omit)).join(" | ")
  if (!schema.properties) return schema.type ?? "params"
  const keys = Object.keys(schema.properties).filter(key => !omit.includes(key))
  if (!keys.length) return ""
  return `{ ${keys.map(key => schema.required?.includes(key) ? key : `${key}?`).join(", ")} }`
}
function resultHint(schema: Schema): string {
  if (schema.items) return `${resultHint(schema.items)}[]`
  return argumentsHint(schema) || "{}"
}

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
function exampleInput(name: ActionName, schema: Schema): string {
  const required = (schema.anyOf?.[0] ?? schema).required ?? []
  const example = examples[name] ?? Object.fromEntries(required.map(key => [key, `<${key}>`]))
  return Object.keys(example).length ? JSON.stringify(example) : ""
}

export const sdkMethods = [
  ...Object.entries(helpers).map(([name, [args, description, example, result, rpc]]) =>
    ({
      name,
      args,
      description,
      example,
      result,
      rpc,
      kind: name.startsWith("cache.") && name !== "cache.getMany" ? "mutation" : "query",
    })),
  ...Object.values(actionContracts).map(({ name, kind, description, params, result }) => ({
    name,
    kind,
    description,
    inputSchema: params,
    outputSchema: result,
    args: argumentsHint(params as Schema),
    viewArgs: name === "widget.load" || name === "widget.readSnapshot" ? argumentsHint(params, ["widgetId"]) : undefined,
    example: exampleInput(name, params as Schema),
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
