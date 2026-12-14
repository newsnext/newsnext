import type { FeedTitle } from "./text.js"
import type { MaybeArray } from "./util.js"
import type { NEWS_ITEM_STAT_KEYS } from "../values/feed.js"

export { NEWS_ITEM_STAT_KEYS } from "../values/feed.js"

export interface SemanticPicture {
  src: string
  /** Human-readable meaning of the picture. */
  label?: string
}

export type NewsItemStatKey = (typeof NEWS_ITEM_STAT_KEYS)[number]
export type NewsItemStats = Partial<Record<NewsItemStatKey, number>>

export type FeedInfoValue = boolean | number | string

/** An entity keeps its identity and all of its representations together. */
export interface FeedEntity {
  id?: string
  name: string
  icon?: string
  url?: string
}

export interface FeedFormattedValue {
  value: FeedInfoValue
  text?: string
  hidden?: boolean
}

export type FeedInfoEntry = FeedInfoValue | FeedEntity | FeedEntity[] | FeedFormattedValue
export type FeedInfo = Record<string, FeedInfoEntry>

export type FeedEntityFields<T> = { [K in keyof FeedEntity]?: T } & { name: T }
export type FeedInfoField<T> = T | FeedEntityFields<T> | { value: T, text?: T, hidden?: boolean }
export type FeedInfoFields<T> = Record<string, FeedInfoField<T> | { items: string, fields: FeedEntityFields<T> }>

export interface NewsItemContent {
  text?: string
  /** Canonical body format; raw HTML is never rendered. */
  markdown?: string
  pictures?: MaybeArray<string>
  /** A compact cover independent of author or source identity. */
  thumbnail?: string
}

export interface NewsItem {
  /** Stable opaque identity within this Feed stream; falls back to URL when omitted. */
  id?: string
  info?: FeedInfo
  /** Title of the news item. */
  title: FeedTitle
  /** URL used to open the news item. */
  url: string
  /** Original publication time in milliseconds. */
  publishedAt?: number
  stats?: NewsItemStats
  /** A visual distinction present only on exceptional items. */
  mark?: SemanticPicture
  /** Content beyond the item title, independent of how the UI presents it. */
  content?: NewsItemContent
}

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
