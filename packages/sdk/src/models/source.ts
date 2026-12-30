import type { FeedDescriptor } from "./feed.js"
import type { sourceDescriptorSchema } from "../schemas/catalog.js"
import type { SchemaValue } from "../schemas/common.js"
import type { sourceIdentityDefinition } from "../schemas/source.js"

export { CATEGORY_IDS } from "../values/feed.js"

/**
 * Source identity: title/icon/color/category describe the source and are
 * inherited by every feed. `color` never belongs in feed, card, or Radar
 * metadata — a card's palette always comes from its source.
 */
export type SourceIdentity = SchemaValue<typeof sourceIdentityDefinition>

/** A platform and its available feeds. */
export interface SourceDescriptor extends Omit<SchemaValue<typeof sourceDescriptorSchema>, "feeds"> {
  feeds: FeedDescriptor[]
}
