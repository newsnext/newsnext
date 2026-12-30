import type { FeedTitle } from "./text.js"
import type { newsItemSchema } from "../schemas/collection.js"
import type { SchemaValue } from "../schemas/common.js"
import type { feedEntityDefinition } from "../schemas/source-metadata.js"

export { NEWS_ITEM_STAT_KEYS } from "../values/feed.js"

/** A normalized item. Its id is stable within a Feed and falls back to url. */
export type NewsItem = SchemaValue<typeof newsItemSchema>
export type SemanticPicture = NonNullable<NewsItem["mark"]>

export type NewsItemStats = NonNullable<NewsItem["stats"]>

/** An entity keeps its identity and all of its representations together. */
export type FeedEntity = SchemaValue<typeof feedEntityDefinition>
export type FeedInfo = NonNullable<NewsItem["info"]>
export type FeedInfoEntry = FeedInfo[string]
export type FeedFormattedValue = Extract<FeedInfoEntry, { value: unknown }>
export type FeedInfoValue = FeedFormattedValue["value"]

export type FeedEntityFields<T> = { [K in keyof FeedEntity]?: T } & { name: T }
export type FeedInfoField<T> = T | FeedEntityFields<T> | { value: T, text?: T, hidden?: boolean }
export type FeedInfoFields<T> = Record<string, FeedInfoField<T> | { items: string, fields: FeedEntityFields<T> }>

/** Raw HTML has already been converted to Markdown at this boundary. */
export type NewsItemContent = NonNullable<NewsItem["content"]>

/** Stable key for items within one Feed stream. */
export function getNewsItemKey(item: Pick<NewsItem, "id" | "url">): string {
  return item.id ? `id:${item.id}` : `url:${item.url}`
}

type OptionalValue<T> = T | null | undefined

export type FeedEntityInput = { [K in keyof FeedEntity]?: OptionalValue<FeedEntity[K]> }
export type FeedInfoInput = Record<string, FeedInfoValue | FeedEntityInput | FeedEntityInput[]
  | { value?: OptionalValue<FeedInfoValue>, text?: OptionalValue<string>, hidden?: boolean }
  | null | undefined>

export interface NewsItemInput {
  id?: OptionalValue<string>
  /** Plain-text collector shorthand is normalized to a one-segment title. */
  title: FeedTitle | string
  url: string
  publishedAt?: OptionalValue<number>
  info?: OptionalValue<FeedInfoInput>
  stats?: OptionalValue<{ [K in keyof NewsItemStats]?: OptionalValue<NewsItemStats[K]> }>
  mark?: OptionalValue<Omit<Partial<SemanticPicture>, "src"> & { src?: OptionalValue<string> }>
  content?: OptionalValue<{
    markdown?: OptionalValue<string>
    text?: OptionalValue<string>
    /** Collector input, converted to Markdown before storage. */
    html?: OptionalValue<string>
    pictures?: OptionalValue<NewsItemContent["pictures"]>
    thumbnail?: OptionalValue<string>
  }>
}
