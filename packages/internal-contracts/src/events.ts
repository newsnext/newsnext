import type { ApplicationData } from "@newsnext/sdk/models"
import type { Static } from "typebox"
import { actionContracts, EmptyObject } from "@newsnext/sdk/actions"
import * as Type from "typebox"
import { rpcInputSchemas } from "./rpc"

const applicationData = Type.Unsafe<ApplicationData>(Type.Object({
  boardOrder: Type.Array(Type.String(), { uniqueItems: true }),
  boards: Type.Record(Type.String(), Type.Unknown()),
  liveCards: Type.Record(Type.String(), Type.Unknown()),
  liveWidgets: Type.Record(Type.String(), Type.Unknown()),
  version: Type.Number(),
}, { additionalProperties: false }))
const uint = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })
const logEntry = Type.Object({
  id: uint,
  timestamp: Type.String(),
  level: Type.Union([Type.Literal("error"), Type.Literal("warn"), Type.Literal("info")]),
  target: Type.String(),
  message: Type.String(),
}, { additionalProperties: false })
const SettingsFields = {
  revision: uint,
  settings: Type.Record(Type.String(), Type.Unknown()),
}

/** Go validation and TypeScript subscribers share these wire payloads. */
export const eventPayloadSchemas = {
  "state": Type.Object({ ...SettingsFields, data: applicationData }, { additionalProperties: false }),
  // Re-read app.state after a missed revision.
  "settings.changed": Type.Object(SettingsFields, { additionalProperties: false }),
  "liveCard.changed": Type.Object({ cardId: Type.String({ minLength: 1 }), state: actionContracts["liveCard.readSnapshot"].result }, { additionalProperties: false }),
  // Inactive LiveCards receive only their presentation summary.
  "liveCard.summary": actionContracts["liveCard.readSummaries"].result.items,
  "itemsRead": rpcInputSchemas["app.readItems"],
  "itemsRead.cleared": EmptyObject,
  "collection.changed": EmptyObject,
  "collection.failed": Type.Object({
    cardId: Type.String({ minLength: 1 }),
    feedId: Type.String({ minLength: 1 }),
  }, { additionalProperties: false }),
  "daemon.webServerChanged": Type.Object({ port: Type.Integer({ minimum: 1, maximum: 65535 }) }, { additionalProperties: false }),
  "logsChanged": Type.Object({ entries: Type.Array(logEntry) }, { additionalProperties: false }),
  "browser.selectionChanged": EmptyObject,
  "browser.changed": EmptyObject,
  "browser.offline": EmptyObject,
  // A Widget catalog or Web access change invalidates the current catalog.
  "daemon.statusChanged": EmptyObject,
  "source.catalogChanged": Type.Object({ feedIds: Type.Array(Type.String(), { uniqueItems: true }) }, { additionalProperties: false }),
  "widget.changed": Type.Object({
    widgetId: Type.String(),
    inputKey: Type.String({ pattern: "^[0-9a-f]{16}$" }),
  }, { additionalProperties: false }),
  "widget.storageChanged": Type.Object({ liveWidgetId: Type.String(), keys: Type.Array(Type.String()) }, { additionalProperties: false }),
}

export type AllEventName = keyof typeof eventPayloadSchemas
export type EventPayload<Name extends AllEventName> = Static<typeof eventPayloadSchemas[Name]>
export type EventEnvelope<Name extends AllEventName = AllEventName> = {
  [EventName in Name]: { name: EventName, payload: EventPayload<EventName> }
}[Name]
