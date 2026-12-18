import type { FeedLocalStorageSecretDefinition, FeedSecretDefinition } from "@newsnext/sdk/models"
import { browser } from "@wxt-dev/browser"
import { withRequestTab, withTemporaryRequestTab } from "./tab-fetch"

const PAGE_REFRESH_WAIT_MS = 8_000
const PAGE_REFRESH_COOLDOWN_MS = 30_000
const recentRefreshAttempts = new Set<string>()

async function readTabSecrets(tabId: number, origin: string, keys: string[], changed?: [number, string][]): Promise<(string | null)[] | undefined> {
  const [execution] = await browser.scripting.executeScript({
    target: { tabId },
    args: changed ? [origin, keys, changed, PAGE_REFRESH_WAIT_MS] : [origin, keys],
    func: (expectedOrigin: string, keys: string[], changed?: [number, string][], waitMs?: number) => {
      if (location.origin !== expectedOrigin || document.readyState !== "complete") return null
      const read = () => keys.map(key => localStorage.getItem(key))
      const hasChanged = (values: (string | null)[]) => changed?.every(([index, previous]) => values[index]?.trim() !== previous) ?? true
      const current = read()
      if (hasChanged(current)) return current
      return new Promise<(string | null)[]>((resolve) => {
        let timer: ReturnType<typeof setTimeout>
        function finish(values: (string | null)[]) {
          clearTimeout(timer)
          window.removeEventListener("storage", onStorage)
          resolve(values)
        }
        function onStorage(event: StorageEvent) {
          if (event.storageArea !== localStorage) return
          const values = read()
          if (hasChanged(values)) finish(values)
        }
        timer = setTimeout(() => finish(read()), waitMs)
        window.addEventListener("storage", onStorage)
      })
    },
  })
  const values = execution?.result
  if (!Array.isArray(values) || values.length !== keys.length || values.some(value => value !== null && typeof value !== "string")) return
  return values
}

async function waitForRefreshedSecrets(tabId: number, origin: string, keys: string[], rejected: [number, string][], signal: AbortSignal) {
  signal.throwIfAborted()
  const canceled = Promise.withResolvers<never>()
  function abort() {
    canceled.reject(signal.reason)
  }
  signal.addEventListener("abort", abort, { once: true })
  try {
    return await Promise.race([readTabSecrets(tabId, origin, keys, rejected), canceled.promise])
  } finally {
    signal.removeEventListener("abort", abort)
  }
}

async function refreshWebsiteSecrets(page: URL, tabId: number, origin: string, keys: string[], rejected: [number, string][], signal: AbortSignal) {
  if (recentRefreshAttempts.has(origin)) return
  recentRefreshAttempts.add(origin)
  try {
    return await withTemporaryRequestTab(page, signal, () => waitForRefreshedSecrets(tabId, origin, keys, rejected, signal))
  } catch {
    signal.throwIfAborted()
  } finally {
    setTimeout(() => recentRefreshAttempts.delete(origin), PAGE_REFRESH_COOLDOWN_MS)
  }
}

async function readWebsiteSecrets(definitions: FeedSecretDefinition[], signal: AbortSignal, tabUrls?: Record<string, string>, rejected?: Record<string, string>): Promise<Record<string, string | null>> {
  const secrets: Record<string, string | null> = Object.create(null)
  const origins = new Map<string, FeedLocalStorageSecretDefinition[]>()
  for (const definition of definitions) {
    signal.throwIfAborted()
    if (definition.type === "cookie") {
      try {
        const cookie = await browser.cookies.get({ url: definition.origin, name: definition.itemKey })
        secrets[definition.key] = cookie?.value || null
      } catch {
        signal.throwIfAborted()
      }
    } else {
      const origin = new URL(definition.origin).origin
      const group = origins.get(origin) ?? []
      group.push(definition)
      origins.set(origin, group)
    }
  }
  for (const [origin, group] of origins) {
    signal.throwIfAborted()
    try {
      const address = tabUrls?.[origin]
      const page = address ? new URL(address) : undefined
      const requestPage = page?.origin === origin ? page : undefined
      const keys = group.map(definition => definition.itemKey)
      const read = async (id: number, opened: boolean) => {
        let values = await readTabSecrets(id, origin, keys)
        if (!values) return
        const unchanged: [number, string][] = []
        for (const [index, definition] of group.entries()) {
          const previous = rejected && Object.hasOwn(rejected, definition.key) ? rejected[definition.key] : undefined
          const value = values[index]?.trim()
          if (definition.refreshWhen !== undefined && value && value === previous) unchanged.push([index, value])
        }
        if (unchanged.length && requestPage) {
          const refreshed = opened
            ? await waitForRefreshedSecrets(id, origin, keys, unchanged, signal)
            : await refreshWebsiteSecrets(requestPage, id, origin, keys, unchanged, signal)
          values = refreshed ?? values
        }
        for (const [index, definition] of group.entries()) {
          const value = values[index]?.trim()
          secrets[definition.key] = !value || unchanged.some(([i, previous]) => i === index && value === previous) ? null : value
        }
      }
      if (requestPage) {
        await withRequestTab(requestPage, signal, read)
      } else {
        const tab = (await browser.tabs.query({ url: `${origin}/*` })).find(tab => !tab.incognito)
        if (tab?.id !== undefined) await read(tab.id, false)
      }
    } catch {
      signal.throwIfAborted()
    }
  }
  signal.throwIfAborted()
  return secrets
}

interface CachedSecret { value: string, original?: string | null, locator: string }
interface CachedScope { updatedAt: number, values: Record<string, CachedSecret> }
const STORAGE_KEY = "source-session-secrets"
const MAX_SCOPES = 128
const MAX_BYTES = 1024 * 1024
let pending: Promise<unknown> = Promise.resolve()

/**
 * Browser storage is the only credential cache. The daemon receives temporary
 * values for an execution and sends refreshed values back to extension storage.
 */
export async function accessSourceSecrets(input: {
  scope: string
  definitions: FeedSecretDefinition[]
  updates?: Record<string, string>
  rejected?: Record<string, string>
  tabUrls?: Record<string, string>
}, signal: AbortSignal): Promise<Record<string, string> | null> {
  if (typeof input.scope !== "string" || !input.scope || input.scope.length > 1000 || !Array.isArray(input.definitions)) throw new Error("Invalid browser credential scope")
  const run = pending.then(async () => {
    signal.throwIfAborted()
    const original = await readWebsiteSecrets(input.definitions, signal, input.tabUrls, input.rejected)
    await browser.storage.local.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" })
    let scopes: Record<string, CachedScope> | undefined
    if (input.definitions.some(definition => definition.cache !== false)) {
      const saved = await browser.storage.local.get(STORAGE_KEY)
      scopes = Object.assign(Object.create(null) as Record<string, CachedScope>, saved[STORAGE_KEY])
    }
    const previous = scopes?.[input.scope]?.values ?? {}
    const values: Record<string, CachedSecret> = Object.assign(Object.create(null), previous)
    const secrets: Record<string, string> = Object.create(null)
    for (const definition of input.definitions) {
      const key = definition.key
      const current = original[key]
      const locator = JSON.stringify([definition.type, definition.origin, definition.itemKey])
      const entry = Object.hasOwn(previous, key) ? previous[key] : undefined
      const cached = entry?.locator === locator ? entry : undefined
      delete values[key]
      // Keep refreshed tokens until the website value changes; missing tabs
      // leave the persistent extension cache intact.
      const value = definition.cache !== false && cached && (current === undefined || current === cached.original) ? cached.value : current
      const update = input.updates && Object.hasOwn(input.updates, key) ? input.updates[key] : undefined
      const resolved = definition.cache !== false && typeof update === "string" ? update : value
      if (resolved) {
        if (resolved.length > 65536) throw new Error("Browser credential exceeds 64 KiB")
        secrets[key] = resolved
        if (definition.cache !== false) values[key] = { value: resolved, original: current === undefined ? cached?.original : current, locator }
      }
    }
    if (!scopes) return input.updates ? null : secrets
    if (Object.keys(values).length) scopes[input.scope] = { updatedAt: Date.now(), values }
    else if (Object.hasOwn(scopes, input.scope)) delete scopes[input.scope]
    else return input.updates ? null : secrets
    const oldest = Object.keys(scopes).filter(key => key !== input.scope).sort((a, b) => scopes[a]!.updatedAt - scopes[b]!.updatedAt)
    const size = () => new TextEncoder().encode(JSON.stringify(scopes)).byteLength
    while ((Object.keys(scopes).length > MAX_SCOPES || size() > MAX_BYTES) && oldest.length) delete scopes[oldest.shift()!]
    if (size() > MAX_BYTES) throw new Error("Browser credential cache exceeds 1 MiB")
    signal.throwIfAborted()
    await browser.storage.local.set({ [STORAGE_KEY]: scopes })
    return input.updates ? null : secrets
  })
  pending = run.catch(() => {})
  return run
}
