import type { Static, TProperties } from "typebox"
import Type from "typebox"

const text = Type.String()
const id = Type.String({ minLength: 1 })
const timestamp = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })
const version = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER })
const limit = Type.Integer({ minimum: 1, maximum: 250 })
const timeout = Type.Integer({ minimum: 1, maximum: 600_000 })
const port = Type.Integer({ minimum: 1, maximum: 65535 })
const record = Type.Record(text, Type.Unknown())
const strings = Type.Array(text)
const object = <T extends TProperties>(properties: T) => Type.Object(properties, { additionalProperties: false })
const empty = object({})
const action = object({ name: text, input: record })
const localAction = object({ name: text, input: record, timeoutMs: Type.Optional(timeout) })
const slices = Type.Array(Type.Union([Type.Literal("settings"), Type.Literal("boards")]), { minItems: 1, uniqueItems: true })
const widgetInput = { widgetId: id, cardIds: Type.Optional(strings), params: Type.Optional(record) }
const historyRange = { from: Type.Optional(timestamp), to: Type.Optional(timestamp) }

/** Wire inputs shared by daemon validation and application transports. Domain checks stay with their owner. */
export const rpcInputSchemas = {
  "app.info": empty,
  "app.state": empty,
  "app.markItemRead": object({ feedId: id, itemId: id }),
  "app.readItems": object({ feedId: id, itemIds: Type.Array(id, { maxItems: 200 }) }),
  "app.feedCatalog": empty,
  "app.exportData": object({ slices }),
  "app.importData": object({ slices, file: record }),
  "app.resetData": object({ boardName: text }),
  "app.connection": empty,
  "app.webAccess": empty,
  "app.invalidateFeedRequests": empty,
  "app.action": action,
  "app.patchSettings": object({ patch: record }),
  "app.selectBrowser": object({ browserId: text }),
  "app.identifyBrowser": object({ origin: text, challenge: text }),
  "app.checkWebPort": object({ port }),
  "app.updateWebAccess": object({ lanAccess: Type.Boolean(), enabled: Type.Optional(Type.Boolean()), port: Type.Optional(port) }),
  "app.ranking": object({ cardId: text, id: Type.Optional(id), url: text, feedVersion: version, params: record }),
  "status": empty,
  "stop": empty,
  "catalog.reload": empty,
  "actions.list": object({ name: Type.Optional(text), prefix: Type.Optional(text) }),
  "actions.execute": action,
  "actions.runDirectory": object({ directory: text, input: record, timeoutMs: Type.Optional(timeout) }),
  "plugins.list": empty,
  "plugins.actions": empty,
  "plugins.execute": localAction,
  "localActions.list": empty,
  "localActions.execute": localAction,
  "javascript.eval": object({ script: text, timeoutMs: Type.Optional(timeout), pretty: Type.Optional(Type.Boolean()) }),
  "widgets.list": empty,
  "widgets.data": object({ ...widgetInput, trigger: Type.Optional(Type.Union([Type.Literal("visible"), Type.Literal("manual")])) }),
  "widgets.readSnapshot": object(widgetInput),
  "widgets.validate": object({ widgetId: Type.Optional(text) }),
  "widgets.create": object({ widgetId: text, preset: Type.Optional(text), force: Type.Optional(Type.Boolean()) }),
  "history.search": object({
    boardIds: Type.Optional(strings),
    cardIds: Type.Optional(strings),
    keyword: Type.Optional(text),
    searchIn: Type.Optional(Type.Union([Type.Literal("title"), Type.Literal("fullText")])),
    direction: Type.Optional(Type.Union([Type.Literal("asc"), Type.Literal("desc")])),
    deduplicateBy: Type.Optional(text),
    limit: Type.Optional(limit),
    cursor: Type.Optional(text),
    ...historyRange,
  }),
  "history.query": Type.Union([
    object({ type: Type.Literal("datasets"), limit: Type.Optional(limit), cursor: Type.Optional(text), historyScopeId: Type.Optional(id), sourceId: Type.Optional(id), feedId: Type.Optional(id), feedVersion: Type.Optional(version) }),
    object({ type: Type.Literal("observations"), datasetId: id, cursor: Type.Optional(timestamp), limit: Type.Optional(limit), ...historyRange }),
    object({ type: Type.Literal("get"), datasetId: id, observedAt: timestamp }),
    object({ type: Type.Literal("compare"), datasetId: id, before: timestamp, after: timestamp }),
  ]),
  "cache.getMany": object({ namespace: text, keys: Type.Array(text, { maxItems: 100 }) }),
  "cache.putMany": object({ namespace: text, entries: Type.Array(object({ key: text, value: Type.Unknown() }), { maxItems: 100 }), ttlMs: Type.Optional(Type.Integer({ minimum: 0, maximum: 315_360_000_000 })) }),
  "collection.status": empty,
}

export type RPCMethod = keyof typeof rpcInputSchemas
export type RPCInput<Name extends RPCMethod> = Static<typeof rpcInputSchemas[Name]>
