import type { Static } from "typebox"
import Type from "typebox"
import { createEventCatalog, defineEventContract } from "./event-definition"

const EmptyObject = Type.Object({}, { additionalProperties: false })

// Daemon-to-UI broadcasts. Payloads stay empty signals: receivers re-pull
// authoritative state through the matching query Action instead of trusting a
// pushed snapshot, so missed messages self-heal on the next poll.
const daemonStatusChangedEvent = defineEventContract({
  description: "Insight catalog or daemon state changed; re-read daemon.getStatus and daemon.getInsights.",
  name: "daemon.statusChanged",
  payload: EmptyObject,
})

const feedCatalogChangedEvent = defineEventContract({
  description: "Feed definitions or catalog priority changed; re-read Feed descriptors and data.",
  name: "source.catalogChanged",
  payload: EmptyObject,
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

export const eventContracts = createEventCatalog([
  browserSelectionChangedEvent,
  browserChangedEvent,
  daemonStatusChangedEvent,
  feedCatalogChangedEvent,
])
export type AllEventName = keyof typeof eventContracts
export type EventPayload<Name extends AllEventName> = Static<typeof eventContracts[Name]["payload"]>
