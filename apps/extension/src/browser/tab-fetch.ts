import type { FetchCode } from "./fetch-error"
import { browser } from "@wxt-dev/browser"
import { BrowserFetchError, fetchFailure, pageFailure } from "./fetch-error"

const REQUEST_TAB_ALARM_PREFIX = "request-tab:"
const REQUEST_TAB_LIFETIME_MS = 60_000
const openingTabs = new Map<string, Promise<number>>()
const unavailableTabs = new Set<number>()
const tabUses = new Map<number, { count: number, expired: boolean }>()

export async function forgetRequestTab(tabId: number): Promise<void> {
  const name = REQUEST_TAB_ALARM_PREFIX + tabId
  await Promise.all([browser.storage.session.remove(name), browser.alarms.clear(name)])
}

export async function expireRequestTabAlarm(name: string): Promise<void> {
  if (!name.startsWith(REQUEST_TAB_ALARM_PREFIX)) return
  await expireRequestTab(Number(name.slice(REQUEST_TAB_ALARM_PREFIX.length)))
}

async function expireRequestTab(tabId: number): Promise<void> {
  const tab = await browser.tabs.get(tabId).catch(() => undefined)
  const name = REQUEST_TAB_ALARM_PREFIX + tabId
  // Session storage survives worker suspension without claiming tabs after a browser restart.
  const { [name]: origin } = await browser.storage.session.get(name)
  if (typeof origin !== "string") return
  const use = tabUses.get(tabId)
  if (use) {
    use.expired = true
    return
  }
  const url = tab?.pendingUrl ?? tab?.url
  if (tab && !tab.active && !tab.pinned && url && new URL(url).origin === origin)
    await removeRequestTab(tabId)
  await browser.storage.session.remove(name)
}

async function removeRequestTab(tabId: number): Promise<void> {
  unavailableTabs.add(tabId)
  try {
    await browser.tabs.remove(tabId).catch(() => {})
  } finally {
    unavailableTabs.delete(tabId)
  }
}

async function openRequestTab(page: URL, temporary = false): Promise<number> {
  // With private access enabled the current window can be incognito.
  const windows = (await browser.windows.getAll({ windowTypes: ["normal"] })).filter(win => !win.incognito)
  const windowId = (windows.find(win => win.focused) ?? windows[0])?.id
  if (windowId === undefined) throw new BrowserFetchError("BROWSER_TAB_UNAVAILABLE", "Open a regular browser window to continue")
  const { id } = await browser.tabs.create({ windowId, url: page.href, active: false })
  if (id === undefined) throw new BrowserFetchError("BROWSER_TAB_UNAVAILABLE", "Request tab is unavailable")
  if (temporary) {
    unavailableTabs.add(id)
    return id
  }
  const name = REQUEST_TAB_ALARM_PREFIX + id
  const when = Date.now() + REQUEST_TAB_LIFETIME_MS
  try {
    await browser.storage.session.set({ [name]: page.origin })
    await browser.alarms.create(name, { when })
  } catch (error) {
    await Promise.allSettled([removeRequestTab(id), forgetRequestTab(id)])
    throw error
  }
  return id
}

export async function withTemporaryRequestTab<T>(page: URL, signal: AbortSignal, run: (tabId: number) => Promise<T>): Promise<T> {
  signal.throwIfAborted()
  const id = await openRequestTab(page, true)
  try {
    signal.throwIfAborted()
    return await run(id)
  } finally {
    await removeRequestTab(id)
  }
}

export async function getRequestTab(tabId: number) {
  try {
    return await browser.tabs.get(tabId)
  } catch (error) {
    throw fetchFailure(error, "BROWSER_TAB_CLOSED")
  }
}

export async function waitForRequestTab(tabId: number, signal: AbortSignal, deadline = Infinity): Promise<string> {
  while (true) {
    signal.throwIfAborted()
    if (Date.now() >= deadline) throw new BrowserFetchError("BROWSER_TIMEOUT", "Request tab timed out")
    const tab = await getRequestTab(tabId)
    if (tab.incognito) throw new BrowserFetchError("BROWSER_PERMISSION_DENIED", "Request tab is private")
    if (tab.status === "complete" && !tab.pendingUrl && tab.url !== "about:blank") {
      if (!tab.url) throw new BrowserFetchError("BROWSER_TAB_UNAVAILABLE", "Request tab URL is unavailable")
      return tab.url
    }
    await new Promise(resolve => setTimeout(resolve, 100))
  }
}

export async function withRequestTab<T>(page: URL, signal: AbortSignal, run: (tabId: number, opened: boolean) => Promise<T>, deadline = Infinity): Promise<T> {
  if (!["http:", "https:"].includes(page.protocol) || page.username || page.password)
    throw new BrowserFetchError("BROWSER_INVALID_REQUEST", "Invalid request tab URL")
  signal.throwIfAborted()
  const tabs = await browser.tabs.query({ url: `${page.origin}/*` })
  signal.throwIfAborted()
  const candidates = tabs.filter(tab => !tab.incognito && tab.id !== undefined && !unavailableTabs.has(tab.id))
  const existing = candidates.find(tab => tab.status === "complete") ?? candidates[0]
  let opening = openingTabs.get(page.origin)
  if (existing?.id === undefined && !opening) {
    opening = openRequestTab(page).catch((error) => {
      openingTabs.delete(page.origin)
      throw error
    })
    openingTabs.set(page.origin, opening)
  }
  const tabId = existing?.id ?? await opening!
  const use = tabUses.get(tabId) ?? { count: 0, expired: false }
  use.count += 1
  tabUses.set(tabId, use)
  try {
    try {
      const url = await waitForRequestTab(tabId, signal, deadline)
      if (new URL(url).origin !== page.origin) throw new BrowserFetchError("BROWSER_PERMISSION_DENIED", "Request tab changed origin")
    } finally {
      if (opening && openingTabs.get(page.origin) === opening)
        openingTabs.delete(page.origin)
    }
    signal.throwIfAborted()
    return await run(tabId, existing?.id === undefined)
  } finally {
    use.count -= 1
    if (use.count === 0) {
      tabUses.delete(tabId)
      if (use.expired) await expireRequestTab(tabId).catch(console.error)
    }
  }
}

interface TabRequest {
  url: string
  method: string
  headers?: [string, string][]
  credentials: RequestCredentials
  body?: string
}

function encodeBody(bytes: Uint8Array): string {
  let binary = ""
  for (let offset = 0; offset < bytes.length; offset += 16_384)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 16_384))
  return btoa(binary)
}

// Chrome serializes the injected function and its arguments into the isolated world.
async function fetchInPage(id: string, origin: string, request: TabRequest, deadline: number, maxBytes: number) {
  const fail = (code: FetchCode, message: string) => ({ error: { code, message } })
  if (location.origin !== origin) return fail("BROWSER_PERMISSION_DENIED", "Request tab changed origin")
  const scope = globalThis as typeof globalThis & { __newsnextTabFetches?: Map<string, AbortController> }
  const pending = scope.__newsnextTabFetches ??= new Map()
  const controller = new AbortController()
  pending.set(id, controller)
  let receivedHeaders = false
  const timer = setTimeout(() => controller.abort(new DOMException("Tab fetch timed out", "TimeoutError")), Math.max(0, deadline - Date.now()))
  try {
    controller.signal.throwIfAborted()
    if (deadline <= Date.now()) return fail("BROWSER_TIMEOUT", "Tab fetch timed out")
    const response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      credentials: request.credentials,
      body: request.body === undefined ? undefined : Uint8Array.from(atob(request.body), char => char.charCodeAt(0)),
      redirect: "error",
      signal: controller.signal,
    })
    receivedHeaders = true
    if (Number(response.headers.get("content-length")) > maxBytes) {
      await response.body?.cancel().catch(() => {})
      return fail("BROWSER_RESPONSE_TOO_LARGE", "Browser response exceeds 16 MiB")
    }
    const chunks: string[] = []
    const reader = response.body?.getReader()
    if (reader) {
      let bytes = 0
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          bytes += value.byteLength
          if (bytes > maxBytes) return fail("BROWSER_RESPONSE_TOO_LARGE", "Browser response exceeds 16 MiB")
          let binary = ""
          for (let offset = 0; offset < value.length; offset += 16_384)
            binary += String.fromCharCode(...value.subarray(offset, offset + 16_384))
          chunks.push(btoa(binary))
        }
      } finally {
        await reader.cancel().catch(() => {})
        reader.releaseLock()
      }
    }
    return { status: response.status, statusText: response.statusText, headers: [...response.headers], url: response.url, chunks }
  } catch (error) {
    // executeScript cannot reliably transfer thrown exceptions between worlds.
    const failure = (controller.signal.reason ?? error) as { name?: string, message?: string, code?: unknown, cause?: { code?: unknown } } | null
    // Tab fetch buffers the body here. A failed read must not replay a request.
    const code = receivedHeaders ? undefined : failure?.code ?? failure?.cause?.code
    return { failure: { name: failure?.name, message: failure?.message, code: typeof code === "string" ? code : undefined } }
  } finally {
    clearTimeout(timer)
    pending.delete(id)
  }
}

function cancelInPage(id: string): void {
  const scope = globalThis as typeof globalThis & { __newsnextTabFetches?: Map<string, AbortController> }
  scope.__newsnextTabFetches?.get(id)?.abort()
}

export async function tabFetch(address: string, url: URL, init: RequestInit & { body?: ArrayBuffer }, deadline: number, maxBytes: number, signal: AbortSignal) {
  const page = URL.parse(address)
  if (!page) throw new BrowserFetchError("BROWSER_INVALID_REQUEST", "Invalid request tab URL")
  try {
    return await withRequestTab(page, signal, id => fetchFromTab(id, page.origin, url, init, deadline, maxBytes, signal), deadline)
  } catch (error) {
    signal.throwIfAborted()
    throw fetchFailure(error, "BROWSER_TAB_UNAVAILABLE")
  }
}

async function fetchFromTab(tabId: number, origin: string, url: URL, init: RequestInit & { body?: ArrayBuffer }, deadline: number, maxBytes: number, signal: AbortSignal) {
  const id = crypto.randomUUID()
  const target = { tabId }
  const request: TabRequest = {
    url: url.href,
    method: init.method ?? "GET",
    headers: init.headers as [string, string][] | undefined,
    credentials: init.credentials ?? "omit",
    ...(init.body === undefined ? {} : { body: encodeBody(new Uint8Array(init.body)) }),
  }
  const canceled = Promise.withResolvers<never>()
  function abort() {
    canceled.reject(signal.reason)
    void browser.scripting.executeScript({ target, world: "ISOLATED", args: [id], func: cancelInPage }).catch(() => {})
  }
  signal.addEventListener("abort", abort, { once: true })
  try {
    const [execution] = await Promise.race([
      browser.scripting.executeScript({
        target,
        world: "ISOLATED",
        args: [id, origin, request, deadline, maxBytes],
        func: fetchInPage,
      }),
      canceled.promise,
    ])
    signal.throwIfAborted()
    if (!execution?.result) throw new Error("Request tab stopped before the response arrived")
    if ("error" in execution.result) throw pageFailure(execution.result.error)
    if (execution.result.failure) throw fetchFailure(execution.result.failure)
    const { chunks, headers, ...metadata } = execution.result
    let index = 0
    return {
      ...metadata,
      headers: new Headers(headers),
      body: new ReadableStream<Uint8Array>({
        pull(controller) {
          const chunk = chunks[index++]
          if (chunk === undefined) controller.close()
          else controller.enqueue(Uint8Array.from(atob(chunk), char => char.charCodeAt(0)))
        },
      }),
    }
  } catch (error) {
    signal.throwIfAborted()
    if (!(error instanceof BrowserFetchError)) await getRequestTab(tabId)
    throw error
  } finally {
    signal.removeEventListener("abort", abort)
  }
}
