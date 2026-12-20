import type { FetchCode } from "./fetch-error"
import { browser } from "@wxt-dev/browser"
import { BrowserFetchError, fetchFailure, pageFailure } from "./fetch-error"
import { getRequestTab, waitForRequestTab, withTemporaryRequestTab } from "./tab-fetch"

// This function is serialized into the isolated world. Only a CSS selector is authored.
async function snapshot(address: string, selector: string, deadline: number, maxBytes: number) {
  const fail = (code: FetchCode, message: string) => ({ error: { code, message } })
  if (location.href !== address || document.contentType !== "text/html")
    return fail("BROWSER_RENDER_FAILED", "Expected an HTML document at the requested URL")
  const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined
  if (navigation?.redirectCount) return fail("BROWSER_RENDER_FAILED", "Render navigation redirected")
  let missing: boolean
  try {
    missing = !!selector && !document.querySelector(selector)
  } catch {
    return fail("BROWSER_INVALID_REQUEST", "Invalid render selector")
  }
  // An HTTP error page may never contain the success selector. Preserve its
  // status and body so the host can apply the request's retry policy.
  const status = navigation?.responseStatus || 200
  if (missing && status < 400) {
    const found = await new Promise<boolean>((resolve) => {
      let timer: ReturnType<typeof setTimeout>
      const observer = new MutationObserver(() => {
        if (!document.querySelector(selector)) return
        observer.disconnect()
        clearTimeout(timer)
        resolve(true)
      })
      timer = setTimeout(() => {
        observer.disconnect()
        resolve(false)
      }, Math.max(0, deadline - Date.now()))
      observer.observe(document, { childList: true, subtree: true, attributes: true })
    })
    if (!found) return fail("BROWSER_SELECTOR_NOT_FOUND", "Timed out waiting for render selector")
  }
  if (location.href !== address) return fail("BROWSER_RENDER_FAILED", "Render page changed URL")
  const html = document.documentElement.outerHTML
  if (html.length > maxBytes || new TextEncoder().encode(html).byteLength > maxBytes)
    return fail("BROWSER_RESPONSE_TOO_LARGE", "Rendered HTML exceeds 16 MiB")
  return { html, status }
}

export async function renderPage(url: URL, input: Record<string, unknown>, deadline: number, maxBytes: number, signal: AbortSignal) {
  const selector = (input.render as { waitFor?: unknown } | null)?.waitFor
  if (url.protocol !== "https:" || url.username || url.password || input.method !== "GET" || input.credentials !== undefined
    || input.hasBody || input.context !== undefined || !Array.isArray(input.headers) || input.headers.length
    || typeof selector !== "string" || selector.length > 1024)
    throw new BrowserFetchError("BROWSER_INVALID_REQUEST", "Invalid render request")

  return withTemporaryRequestTab(url, signal, async (tabId) => {
    if (await waitForRequestTab(tabId, signal, deadline) !== url.href)
      throw new BrowserFetchError("BROWSER_RENDER_FAILED", "Render page changed URL")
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
      if ("error" in execution.result) throw pageFailure(execution.result.error)
      const current = await getRequestTab(tabId)
      if (current.incognito || current.url !== url.href || current.pendingUrl || current.status !== "complete") throw new BrowserFetchError("BROWSER_RENDER_FAILED", "Render page changed URL")
      signal.throwIfAborted()
      const { html, status } = execution.result
      const response = new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8" } })
      return { url: String(input.url), status, statusText: response.statusText, headers: response.headers, body: response.body }
    } catch (error) {
      signal.throwIfAborted()
      if (!(error instanceof BrowserFetchError)) await getRequestTab(tabId)
      throw fetchFailure(error, "BROWSER_RENDER_FAILED")
    } finally {
      signal.removeEventListener("abort", abort)
    }
  }).catch((error) => {
    signal.throwIfAborted()
    throw fetchFailure(error, "BROWSER_TAB_UNAVAILABLE")
  })
}
