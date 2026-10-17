import type { Static } from "typebox"
import { createEventCatalog, defineEventContract } from "./definition.js"
import { EmptyObject } from "./schema.js"

// Daemon-to-UI broadcasts. Payloads stay empty signals: receivers re-pull
// authoritative state through the matching query Action instead of trusting a
// pushed snapshot, so missed messages self-heal on the next poll.
const daemonStatusChangedEvent = defineEventContract({
  description: "Insight catalog or daemon state changed; re-read daemon.getStatus and daemon.getInsights.",
  name: "daemon.statusChanged",
  payload: EmptyObject,
})

const sourceCatalogChangedEvent = defineEventContract({
  description: "Source definitions or catalog priority changed; re-read Source descriptors and data.",
  name: "source.catalogChanged",
  payload: EmptyObject,
})

export const eventContracts = createEventCatalog([
  daemonStatusChangedEvent,
  sourceCatalogChangedEvent,
])
export type AllEventName = keyof typeof eventContracts
export type EventPayload<Name extends AllEventName> = Static<typeof eventContracts[Name]["payload"]>
