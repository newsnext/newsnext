import type { FeedEntity } from "../typings/items"

/** Identity is explicit; labels and picture URLs never establish entity equality. */
export function feedEntityIdentity(entity: Partial<FeedEntity>): string | undefined {
  return entity.id ? `id:${entity.id}` : entity.url ? `url:${entity.url}` : undefined
}
