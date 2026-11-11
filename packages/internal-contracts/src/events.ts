import type { Static } from "typebox"
import Type from "typebox"
import { createEventCatalog, defineEventContract } from "./event-definition"

const EmptyObject = Type.Object({}, { additionalProperties: false })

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
  description: "Browser connections or selection changed; re-read app.connection and retry browser-dependent data.",
  name: "browser.changed",
  payload: EmptyObject,
})

const browserSelectionChangedEvent = defineEventContract({
  description: "The browser used by Feed execution changed; refresh browser-dependent data.",
  name: "browser.selectionChanged",
  payload: EmptyObject,
})

const widgetChangedEvent = defineEventContract({
  description: "Widget data changed; re-read its persisted snapshot.",
  name: "widget.changed",
  payload: Type.Object({ widgetId: Type.String() }, { additionalProperties: false }),
})

export const eventContracts = createEventCatalog([
  browserSelectionChangedEvent,
  browserChangedEvent,
  daemonStatusChangedEvent,
  feedCatalogChangedEvent,
  widgetChangedEvent,
])
export type AllEventName = keyof typeof eventContracts
export type EventPayload<Name extends AllEventName> = Static<typeof eventContracts[Name]["payload"]>
