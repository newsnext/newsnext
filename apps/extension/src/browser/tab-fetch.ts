import { browser } from "@wxt-dev/browser"

const openingTabs = new Map<string, Promise<number>>()
const temporaryTabs = new Set<number>()

export async function withTemporaryRequestTab<T>(address: string, signal: AbortSignal, run: () => Promise<T>): Promise<T> {
  signal.throwIfAborted()
  const { id } = await browser.tabs.create({ url: address, active: false })
  if (id === undefined) throw new Error("Request tab is unavailable")
  temporaryTabs.add(id)
  try {
    signal.throwIfAborted()
    return await run()
  } finally {
    await browser.tabs.remove(id).catch(() => {})
    temporaryTabs.delete(id)
  }
}

export async function requestTab(address: string, signal: AbortSignal): Promise<{ id: number, opened: boolean }> {
  const page = new URL(address)
  if (!["http:", "https:"].includes(page.protocol) || page.username || page.password)
    throw new Error("Invalid request tab URL")
  signal.throwIfAborted()
  const tabs = await browser.tabs.query({ url: `${page.origin}/*` })
  signal.throwIfAborted()
  const candidates = tabs.filter(tab => tab.id !== undefined && !temporaryTabs.has(tab.id))
  const existing = candidates.find(tab => tab.status === "complete") ?? candidates[0]
  let opening = openingTabs.get(page.origin)
  if (existing?.id === undefined && !opening) {
    opening = browser.tabs.create({ url: page.href, active: false }).then((tab) => {
      if (tab.id === undefined) throw new Error("Request tab is unavailable")
      return tab.id
    })
    openingTabs.set(page.origin, opening)
  }
  try {
    const tabId = existing?.id ?? await opening!
    while (true) {
      signal.throwIfAborted()
      const tab = await browser.tabs.get(tabId)
      if (tab.status === "complete") {
        if (!tab.url || new URL(tab.url).origin !== page.origin) throw new Error("Request tab changed origin")
        return { id: tabId, opened: existing?.id === undefined }
      }
      await new Promise(resolve => setTimeout(resolve, 100))
    }
  } finally {
    if (opening && openingTabs.get(page.origin) === opening)
      openingTabs.delete(page.origin)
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
  if (location.origin !== origin) throw new Error("Request tab changed origin")
  const scope = globalThis as typeof globalThis & { __newsnextTabFetches?: Map<string, AbortController> }
  const pending = scope.__newsnextTabFetches ??= new Map()
  const controller = new AbortController()
  pending.set(id, controller)
  const timer = setTimeout(() => controller.abort(), Math.max(0, deadline - Date.now()))
  try {
    controller.signal.throwIfAborted()
    if (deadline <= Date.now()) throw new Error("Tab fetch timed out")
    const response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      credentials: request.credentials,
      body: request.body === undefined ? undefined : Uint8Array.from(atob(request.body), char => char.charCodeAt(0)),
      redirect: "error",
      signal: controller.signal,
    })
    if (Number(response.headers.get("content-length")) > maxBytes) {
      await response.body?.cancel()
      throw new Error("Browser response exceeds 16 MiB")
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
          if (bytes > maxBytes) throw new Error("Browser response exceeds 16 MiB")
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
  const { id: tabId } = await requestTab(address, signal)
  signal.throwIfAborted()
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
        args: [id, new URL(address).origin, request, deadline, maxBytes],
        func: fetchInPage,
      }),
      canceled.promise,
    ])
    signal.throwIfAborted()
    if (!execution?.result) throw new Error("Request tab stopped before the response arrived")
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
  } finally {
    signal.removeEventListener("abort", abort)
  }
}
