import type { FeedEntity } from "./items"

/** Ordered title segments; entities retain their public identity and links. */
export type FeedTitle = readonly (string | FeedEntity)[]
