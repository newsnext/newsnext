import type { NewsItemInput, SourceLoaderOutput } from "@newsnext/sdk/models"
import type { LoaderContext } from "@newsnext/source-engine/types"
import type { NormalizedLoaderOutput } from "../loader-result"
import { load } from "cheerio/slim"
import { decodeHTMLStrict } from "entities"
import { XMLParser } from "fast-xml-parser"
import { resolveSourceLoaderResultUrls } from "../base-url"
import { validateSourceLoaderOutput } from "../loader-result"
import { normalizeLoaderMetadata, requestLoaderResponse } from "./shared"

const JSON_FEED_VERSIONS = new Set([
  "https://jsonfeed.org/version/1",
  "https://jsonfeed.org/version/1.1",
])
const MAX_DERIVED_TITLE_LENGTH = 200

interface ParsedFeedItem {
  item: NewsItemInput
  updatedAt?: number
}

/**
 * RSS/Atom/JSON Feed loader (URL only). Linkless entries get stable `#guid`
 * URLs; entries without title+URL are dropped.
 */
export async function loadRss(
  { url }: { url: string },
  loaderContext: LoaderContext = {},
): Promise<NormalizedLoaderOutput> {
  const response = await requestLoaderResponse({ url }, loaderContext)
  const data = parseRss(await response.text())
  if (!data?.items.length) throw new Error("Cannot fetch RSS data")

  return resolveSourceLoaderResultUrls(data, response.url || url)
}

export function parseRss(data: string): NormalizedLoaderOutput | undefined {
  try {
    const result = data.trimStart().startsWith("{")
      ? parseJsonFeed(data)
      : parseXmlFeed(data)
    return result ? validateSourceLoaderOutput(result) : undefined
  } catch {
    // WHY: a malformed feed must yield "no data", not throw; callers use undefined to try the next parser/fallback.
    return undefined
  }
}

function parseXmlFeed(data: string): SourceLoaderOutput | undefined {
  const xml = new XMLParser({
    attributeNamePrefix: "",
    textNodeName: "$text",
    ignoreAttributes: false,
  })
  const result = xml.parse(data as string)
  let channel = result.rss?.channel ?? result.feed ?? result.source
  if (Array.isArray(channel)) channel = channel[0]
  if (!isRecord(channel)) return

  const home = readXmlFeedHome(channel.link)
  const itemInput = channel.item ?? channel.entry
  const parsedItems = (Array.isArray(itemInput) ? itemInput : itemInput ? [itemInput] : [])
    .filter(isRecord)
    .map(item => parseXmlFeedItem(item, home))
    .filter((item): item is ParsedFeedItem => item !== undefined)

  return createParsedFeed(parsedItems, {
    badge: readXmlImageUrl(channel.image),
    desc: readXmlOptionalText(channel.description ?? channel.subtitle),
    home,
    title: readXmlOptionalText(channel.title),
  })
}

function parseXmlFeedItem(
  item: Record<string, unknown>,
  feedHome: string | undefined,
): ParsedFeedItem | undefined {
  const title = readXmlText(item.title)
  const url = readXmlLink(item.link)
    || createFeedHomeItemUrl(feedHome, readXmlText(item.guid ?? item.id))
  // WHY: drop title-less/linkless entries silently; one bad entry must not fail the whole feed.
  if (!title || !url) return

  const updatedAt = parseOptionalTimestamp(item.updated)
  return {
    updatedAt,
    item: {
      title,
      url,
      publishedAt: parseOptionalTimestamp(item.published ?? item.pubDate ?? item.created)
        // WHY: fall back to the update time here; downstream sorting/inference sees only publishedAt, never a second time field.
        ?? updatedAt,
      author: parseXmlAuthor(item.author ?? item.creator ?? item["dc:creator"]),
      content: parseXmlContent(item),
    },
  }
}

function parseJsonFeed(data: string): SourceLoaderOutput | undefined {
  const feed: unknown = JSON.parse(data)
  if (!isRecord(feed)) return

  const title = readString(feed.title)
  if (
    !JSON_FEED_VERSIONS.has(readString(feed.version))
    || !title
    || !Array.isArray(feed.items)
  ) {
    return
  }

  const home = readString(feed.home_page_url)
  const parsedItems = feed.items
    .filter(isRecord)
    .map(item => parseJsonFeedItem(item, home))
    .filter((item): item is ParsedFeedItem => item !== undefined)

  return createParsedFeed(parsedItems, {
    badge: readString(feed.icon) || readString(feed.favicon),
    desc: readString(feed.description),
    home,
    title,
  })
}

function parseJsonFeedItem(
  item: Record<string, unknown>,
  feedHome: string,
): ParsedFeedItem | undefined {
  const title = readJsonFeedItemTitle(item)
  const url = readJsonFeedItemUrl(item)
    || createFeedHomeItemUrl(feedHome, readString(item.id))
  if (!title || !url) return

  const authorInput = Array.isArray(item.authors)
    ? item.authors.find(isRecord)
    : isRecord(item.author) ? item.author : undefined
  const authorName = authorInput ? readString(authorInput.name) : ""
  const authorAvatar = authorInput ? readString(authorInput.avatar) : ""

  const updatedAt = parseOptionalTimestamp(item.date_modified)
  return {
    updatedAt,
    item: {
      title,
      url,
      publishedAt: parseOptionalTimestamp(item.date_published)
        ?? updatedAt,
      author: { name: authorName || undefined },
      icon: {
        kind: "author",
        label: authorName || undefined,
        src: authorAvatar || undefined,
      },
      content: parseJsonFeedContent(item),
    },
  }
}

function readJsonFeedItemTitle(item: Record<string, unknown>): string {
  const title = readString(item.title)
  if (title) return title

  const text = readString(item.summary) || readString(item.content_text)
  if (text) return deriveTitle(text)

  const html = readString(item.content_html)
  return html ? deriveTitle(load(html).text()) : ""
}

function readJsonFeedItemUrl(item: Record<string, unknown>): string {
  const url = readString(item.url) || readString(item.external_url)
  if (url) return url

  const id = readString(item.id)
  if (!id) return ""
  try {
    const parsed = new URL(id)
    return ["http:", "https:"].includes(parsed.protocol) ? parsed.href : ""
  } catch {
    return ""
  }
}

function createFeedHomeItemUrl(feedHome: string | undefined, identifier: string): string {
  if (!feedHome || !identifier) return feedHome ?? ""
  const baseUrl = feedHome.split("#", 1)[0]
  return `${baseUrl}#guid=${encodeURIComponent(identifier)}`
}

function deriveTitle(value: string): string {
  const title = value.replace(/\s+/g, " ").trim()
  return title.length > MAX_DERIVED_TITLE_LENGTH
    ? `${title.slice(0, MAX_DERIVED_TITLE_LENGTH - 1).trimEnd()}…`
    : title
}

function createParsedFeed(
  parsedItems: ParsedFeedItem[],
  metadata: Record<string, unknown>,
): SourceLoaderOutput {
  // WHY: only re-sort when the feed is already update-ordered; blindly sorting by publishedAt would scramble curated feed order.
  const orderedByUpdateTime = parsedItems.every((entry, index) => (
    entry.updatedAt !== undefined
    && (index === 0 || entry.updatedAt <= (parsedItems[index - 1]?.updatedAt ?? Number.NEGATIVE_INFINITY))
  ))
  if (orderedByUpdateTime) {
    parsedItems.sort((left, right) => (right.item.publishedAt ?? 0) - (left.item.publishedAt ?? 0))
  }

  return {
    items: parsedItems.map(entry => entry.item),
    metadata: normalizeLoaderMetadata(metadata),
  }
}

function parseXmlAuthor(value: unknown): NewsItemInput["author"] {
  const authorValue = Array.isArray(value) ? value[0] : value
  const name = isRecord(authorValue)
    ? readXmlText(authorValue.name) || readXmlText(authorValue)
    : readXmlText(authorValue)
  if (!name) return undefined
  const home = isRecord(authorValue) ? readXmlLink(authorValue.uri ?? authorValue.url) : ""
  return { name, home: home || undefined }
}

function parseXmlContent(item: Record<string, unknown>): NewsItemInput["content"] {
  const html = readXmlOptionalText(item["content:encoded"])
  if (html) return { html }
  const fallbackHtml = readXmlOptionalText(item.summary ?? item.description ?? item.content)
  return fallbackHtml ? { html: fallbackHtml } : undefined
}

function parseJsonFeedContent(item: Record<string, unknown>): NewsItemInput["content"] {
  const html = readString(item.content_html)
  const text = readString(item.summary) || readString(item.content_text)
  const image = readString(item.image) || readString(item.banner_image)
  if (!html && !text && !image) return undefined
  return {
    html: html || undefined,
    text: html ? undefined : text || undefined,
    pictures: image || undefined,
  }
}

function parseOptionalTimestamp(value: unknown): number | undefined {
  const text = readXmlOptionalText(value)
  if (!text) return

  const timestamp = new Date(text).getTime()
  return Number.isFinite(timestamp) ? timestamp : undefined
}

function readXmlImageUrl(value: unknown): string | undefined {
  const image = Array.isArray(value) ? value[0] : value
  if (!isRecord(image)) return
  return readXmlOptionalText(image.url)
}

function readXmlLink(value: unknown): string {
  if (typeof value === "string") return value
  if (!isRecord(value)) return ""
  return typeof value.href === "string" ? value.href : ""
}

function readXmlFeedHome(value: unknown): string | undefined {
  const links = Array.isArray(value) ? value : [value]
  for (const link of links) {
    if (typeof link === "string" && link) {
      return link
    }
    if (
      isRecord(link)
      && link.rel !== "self"
      && typeof link.href === "string"
      && link.href
    ) {
      return link.href
    }
  }
}

function readXmlOptionalText(value: unknown): string | undefined {
  const text = readXmlText(value)
  return text || undefined
}

function readXmlText(value: unknown): string {
  if (typeof value === "string") return decodeHTMLStrict(value)
  if (!isRecord(value)) return ""
  return typeof value.$text === "string" ? decodeHTMLStrict(value.$text) : ""
}

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
