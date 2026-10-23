import type { FeedEntity, FeedInfoValue } from "./items"

/** Resolved display text. Semantic keys and raw values come from Feed info, never field paths. */
export interface FeedTextPart {
  entity?: FeedEntity
  text: string
  key?: string
  value?: FeedInfoValue
  icon?: string
  home?: string
}
export type FeedText = string | (string | FeedTextPart)[]
