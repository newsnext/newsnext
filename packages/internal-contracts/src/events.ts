import type { LiveCardSummary } from "@newsnext/sdk/models"
import type { Static } from "typebox"
import { actionContracts } from "@newsnext/sdk/actions"
import { logEntrySchema } from "@newsnext/sdk/models"
import * as Type from "typebox"
import { createEventCatalog, defineEventContract } from "./event-definition"
import { rpcInputSchemas } from "./rpc"

const EmptyObject = Type.Object({}, { additionalProperties: false })
const Revision = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })
const SettingsFields = {
  revision: Revision,
  settings: Type.Record(Type.String(), Type.Unknown()),
}

const stateEvent = defineEventContract({
  description: "Authoritative application state after a committed mutation.",
  name: "state",
  payload: Type.Object({ ...SettingsFields, data: actionContracts["application.replace"].params }, { additionalProperties: false }),
})

const settingsChangedEvent = defineEventContract({
  description: "Revisioned settings update; re-read app.state after a missed revision.",
  name: "settings.changed",
  payload: Type.Object(SettingsFields, { additionalProperties: false }),
})

const liveCardChangedEvent = defineEventContract({
  description: "Daemon-ordered LiveCard content and presentation update.",
  name: "liveCard.changed",
  payload: Type.Object({ cardId: Type.String({ minLength: 1 }), state: actionContracts["liveCard.readSnapshot"].result }, { additionalProperties: false }),
})

const liveCardSummaryEvent = defineEventContract({
  description: "Presentation change for a LiveCard outside this Web client's active queries.",
  name: "liveCard.summary",
  payload: Type.Unsafe<LiveCardSummary>(Type.Index(actionContracts["liveCard.readSummaries"].result, Type.Number())),
})

const itemsReadEvent = defineEventContract({
  description: "Item IDs marked as read within one Feed.",
  name: "itemsRead",
  payload: rpcInputSchemas["app.readItems"],
})

const itemsReadClearedEvent = defineEventContract({
  description: "Read records were removed. Refresh mounted item status.",
  name: "itemsRead.cleared",
  payload: EmptyObject,
})

const collectionChangedEvent = defineEventContract({
  description: "Collection status changed; re-read collection.status.",
  name: "collection.changed",
  payload: EmptyObject,
})

const collectionFailedEvent = defineEventContract({
  description: "An automatic collection attempt failed; repeated failures are suppressed until recovery.",
  name: "collection.failed",
  payload: Type.Object({
    cardId: Type.String({ minLength: 1 }),
    feedId: Type.String({ minLength: 1 }),
  }, { additionalProperties: false }),
})

const webServerChangedEvent = defineEventContract({
  description: "Reconnect to the Web server's new port.",
  name: "daemon.webServerChanged",
  payload: Type.Object({ port: Type.Integer({ minimum: 1, maximum: 65535 }) }, { additionalProperties: false }),
})

const logsChangedEvent = defineEventContract({
  description: "New diagnostic log entries on the IPC log stream.",
  name: "logsChanged",
  payload: Type.Object({ entries: Type.Array(logEntrySchema) }, { additionalProperties: false }),
})

// Daemon-to-UI invalidation signals. Catalog changes identify affected Feeds;
// receivers re-pull authoritative state rather than executable definitions.
const daemonStatusChangedEvent = defineEventContract({
  description: "Widget catalog or daemon state changed; re-read daemon.getStatus and daemon.getWidgets.",
  name: "daemon.statusChanged",
  payload: EmptyObject,
})

const feedCatalogChangedEvent = defineEventContract({
  description: "Feed definitions or catalog priority changed; re-read Feed descriptors and data.",
  name: "source.catalogChanged",
  payload: Type.Object({ feedIds: Type.Array(Type.String(), { uniqueItems: true }) }, { additionalProperties: false }),
})

const browserChangedEvent = defineEventContract({
  description: "Browser connections or selection changed; re-read app.connection.",
  name: "browser.changed",
  payload: EmptyObject,
})

const browserOfflineEvent = defineEventContract({
  description: "The selected browser disconnected and no replacement became available.",
  name: "browser.offline",
  payload: EmptyObject,
})

const browserSelectionChangedEvent = defineEventContract({
  description: "The browser used by Feed execution changed; refresh browser-dependent data.",
  name: "browser.selectionChanged",
  payload: EmptyObject,
})

const widgetChangedEvent = defineEventContract({
  description: "Re-read the persisted Widget snapshot for matching parameters and card scope.",
  name: "widget.changed",
  payload: Type.Object({
    widgetId: Type.String(),
    inputKey: Type.String({ pattern: "^[0-9a-f]{16}$" }),
  }, { additionalProperties: false }),
})

export const eventContracts = createEventCatalog([
  stateEvent,
  settingsChangedEvent,
  liveCardChangedEvent,
  liveCardSummaryEvent,
  itemsReadEvent,
  itemsReadClearedEvent,
  collectionChangedEvent,
  collectionFailedEvent,
  webServerChangedEvent,
  logsChangedEvent,
  browserSelectionChangedEvent,
  browserChangedEvent,
  browserOfflineEvent,
  daemonStatusChangedEvent,
  feedCatalogChangedEvent,
  widgetChangedEvent,
  defineEventContract({
    name: "widget.storageChanged",
    description: "An instance committed storage changes. Read changed keys from its own storage.",
    payload: Type.Object({ liveWidgetId: Type.String(), keys: Type.Array(Type.String()) }, { additionalProperties: false }),
  }),
])
export type AllEventName = keyof typeof eventContracts
export type EventPayload<Name extends AllEventName> = Static<typeof eventContracts[Name]["payload"]>
export type EventEnvelope<Name extends AllEventName = AllEventName> = {
  [EventName in Name]: { name: EventName, payload: EventPayload<EventName> }
}[Name]

/** Generated Go contracts consume the same payload schemas as TypeScript subscribers. */
export const eventPayloadSchemas = Object.fromEntries(Object.values(eventContracts).map(event => [event.name, event.payload])) as {
  [Name in AllEventName]: typeof eventContracts[Name]["payload"]
}
