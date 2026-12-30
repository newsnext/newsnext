import type { FeedEntity } from "./items.js"
import type { SchemaValue } from "../schemas/common.js"
import type { feedTitleDefinition } from "../schemas/source-metadata.js"

/** Ordered title segments; entities retain their public identity and links. */
export type FeedTitle = SchemaValue<typeof feedTitleDefinition>

/** Derive readable text at text-only boundaries; keep title segments intact in data. */
export function feedText(value: FeedTitle | string | undefined): string {
  const parts = typeof value === "string" ? [value] : value ?? []
  return parts.map(part => (typeof part === "string" ? part : part.name).trim()).filter(Boolean).join(" · ")
}

/** Identity is explicit; labels and picture URLs never establish entity equality. */
export function feedEntityIdentity(entity: Partial<FeedEntity>): string | undefined {
  return entity.id ? `id:${entity.id}` : entity.url ? `url:${entity.url}` : undefined
}
