import { browser } from "@wxt-dev/browser"
import { waitForRequestTab, withTemporaryRequestTab } from "./tab-fetch"

// This function is serialized into the isolated world. Only a CSS selector is authored.
async function snapshot(address: string, selector: string, deadline: number, maxBytes: number) {
  if (location.href !== address || document.contentType !== "text/html")
    throw new Error("Expected an HTML document at the requested URL")
  const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined
  if (navigation?.redirectCount) throw new Error("Render navigation redirected")
  if (selector && !document.querySelector(selector)) {
    await new Promise<void>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout>
      const observer = new MutationObserver(() => {
        if (!document.querySelector(selector)) return
        observer.disconnect()
        clearTimeout(timer)
        resolve()
      })
      timer = setTimeout(() => {
        observer.disconnect()
        reject(new Error("Timed out waiting for render selector"))
      }, Math.max(0, deadline - Date.now()))
      observer.observe(document, { childList: true, subtree: true, attributes: true })
    })
  }
  if (location.href !== address) throw new Error("Render page changed URL")
  const html = document.documentElement.outerHTML
  if (html.length > maxBytes || new TextEncoder().encode(html).byteLength > maxBytes)
    throw new Error("Rendered HTML exceeds 16 MiB")
  return { html, status: navigation?.responseStatus || 200 }
}

export async function renderPage(url: URL, input: Record<string, unknown>, deadline: number, maxBytes: number, signal: AbortSignal) {
  const selector = (input.render as { waitFor?: unknown } | null)?.waitFor
  if (url.protocol !== "https:" || url.username || url.password || input.method !== "GET" || input.credentials !== undefined
    || input.hasBody || input.context !== undefined || !Array.isArray(input.headers) || input.headers.length
    || typeof selector !== "string" || selector.length > 1024)
    throw new Error("Invalid render request")

  return withTemporaryRequestTab(url, signal, async (tabId) => {
    if (await waitForRequestTab(tabId, signal, deadline) !== url.href)
      throw new Error("Render page changed URL")
    signal.throwIfAborted()
    const canceled = Promise.withResolvers<never>()
    const abort = () => canceled.reject(signal.reason)
    signal.addEventListener("abort", abort, { once: true })
    try {
      const [execution] = await Promise.race([
        browser.scripting.executeScript({
          target: { tabId },
          world: "ISOLATED",
          args: [url.href, selector, deadline, maxBytes],
          func: snapshot,
        }),
        canceled.promise,
      ])
      signal.throwIfAborted()
      if (!execution?.result) throw new Error("Unable to read rendered HTML")
      const current = await browser.tabs.get(tabId)
      if (current.incognito || current.url !== url.href || current.pendingUrl || current.status !== "complete") throw new Error("Render page changed URL")
      signal.throwIfAborted()
      const { html, status } = execution.result
      const response = new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8" } })
      return { url: String(input.url), status, statusText: response.statusText, headers: response.headers, body: response.body }
    } finally {
      signal.removeEventListener("abort", abort)
    }
  })
}
