import type { DiscoveredRssFeed } from "@newsnext/application/radar/rss"
import { browser } from "@wxt-dev/browser"

/** This reader is serialized into the tab and must not close over module state. */
export function discoverPageFeeds(expectedUrl: string): DiscoveredRssFeed[] {
  if (document.location.href !== expectedUrl) return []
  const feeds = new Map<string, DiscoveredRssFeed>()
  const normalize = (value: string | null): string | undefined => {
    if (!value || value.length > 8192) return
    try {
      const url = new URL(value.replace(/^feed:\/\//i, "https://").replace(/^feed:/i, ""), document.baseURI)
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return
      url.hash = ""
      return url.href
    } catch {
      return undefined
    }
  }
  const icon = normalize(document.querySelector<HTMLLinkElement>("link[rel~=\"icon\"]")?.getAttribute("href") ?? null)
  const add = (value: string | null, title?: string | null) => {
    const url = normalize(value)
    if (url && !feeds.has(url) && feeds.size < 64)
      feeds.set(url, { url, title: (title?.trim() || document.title || new URL(url).hostname).slice(0, 500), ...(icon ? { icon } : {}) })
  }
  const rootName = document.documentElement.localName.toLowerCase()
  let content = ["rss", "feed", "rdf"].includes(rootName) ? document.documentElement.outerHTML : document.querySelector("body > pre")?.textContent
  content ??= document.querySelector("#webkit-xml-viewer-source-xml")?.textContent
  if (content && content.length <= 2 * 1024 * 1024) {
    if (content.trimStart().startsWith("{")) {
      try {
        const feed = JSON.parse(content)
        if (typeof feed.version === "string" && feed.version.startsWith("https://jsonfeed.org/version/") && Array.isArray(feed.items))
          add(expectedUrl, typeof feed.title === "string" ? feed.title : undefined)
      } catch { /* Ordinary JSON documents are not feeds. */ }
    } else {
      const xml = new DOMParser().parseFromString(content, "application/xml")
      if (!xml.querySelector("parsererror") && ["rss", "feed", "rdf"].includes(xml.documentElement.localName.toLowerCase()))
        add(expectedUrl, xml.querySelector("channel > title, feed > title, title")?.textContent)
    }
    if (feeds.size) return [...feeds.values()]
  }
  const types = /^(?:application|text)\/(?:rss|atom|rdf)(?:\+xml)?$|^application\/feed\+json$/i
  for (const link of document.querySelectorAll<HTMLLinkElement>("link[type][href]")) {
    if (types.test(link.type.split(";", 1)[0]!.trim())) add(link.getAttribute("href"), link.title)
  }
  for (const anchor of document.querySelectorAll<HTMLAnchorElement>("a[href^=\"feed:\"]"))
    add(anchor.getAttribute("href"), anchor.title || anchor.textContent)
  for (const anchor of document.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    const href = anchor.getAttribute("href")!
    if (/\/(?:feed|rss|atom)(?:\.(?:xml|rss|atom|json))?\/?(?:[?#]|$)/i.test(href))
      add(href, anchor.title || anchor.textContent)
  }
  return [...feeds.values()]
}

export async function readPageFeeds(tabId: number, url: string): Promise<DiscoveredRssFeed[]> {
  const [execution] = await browser.scripting.executeScript<[string], DiscoveredRssFeed[]>({
    target: { tabId },
    args: [url],
    func: discoverPageFeeds,
  }).catch(() => [])
  const feeds = execution?.result ?? []
  if (feeds.length || !/^https?:/.test(url) || !/\.(?:xml|rss|atom|json)(?:[?#]|$)|\/(?:feed|rss|atom)\/?(?:[?#]|$)/i.test(url)) return feeds
  // Browser XML viewers may not permit script injection into a direct feed.
  try {
    const response = await fetch(url, { credentials: "include", signal: AbortSignal.timeout(5000) })
    if (!response.ok || !response.body || Number(response.headers.get("content-length")) > 2 * 1024 * 1024) {
      await response.body?.cancel()
      return feeds
    }
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let text = ""
    let size = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > 2 * 1024 * 1024) return feeds
        text += decoder.decode(value, { stream: true })
      }
      text += decoder.decode()
    } finally {
      await reader.cancel().catch(() => {})
    }
    if (/^\s*(?:<\?xml[^>]*>\s*)?<(?:rss|feed|rdf:RDF)\b/i.test(text)) return [{ url }]
    const feed = JSON.parse(text)
    if (typeof feed.version === "string" && feed.version.startsWith("https://jsonfeed.org/version/") && Array.isArray(feed.items))
      return [{ url, ...(typeof feed.title === "string" ? { title: feed.title.slice(0, 500) } : {}) }]
  } catch { /* Failed probes must not suppress other discovery results. */ }
  return feeds
}
