import type { FeedSecretDefinition } from "@newsnext/sdk/models"
import { browser } from "@wxt-dev/browser"

async function readSessionSecrets(definitions: FeedSecretDefinition[], signal: AbortSignal): Promise<Record<string, string | null>> {
  const secrets: Record<string, string | null> = Object.create(null)
  for (const definition of definitions) {
    signal.throwIfAborted()
    if (definition.type === "cookie") {
      const cookie = await browser.cookies.get({ url: definition.origin, name: definition.itemKey })
      secrets[definition.key] = cookie?.value || null
    } else {
      const [tab] = await browser.tabs.query({ url: `${definition.origin.replace(/\/$/, "")}/*` })
      if (tab?.id === undefined)
        continue
      const [result] = await browser.scripting.executeScript({ target: { tabId: tab.id }, args: [definition.itemKey], func: key => localStorage.getItem(key) })
      secrets[definition.key] = typeof result?.result === "string" ? result.result.trim() || null : null
    }
  }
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
export async function accessSessionSecrets(input: {
  scope: string
  definitions: FeedSecretDefinition[]
  updates?: Record<string, string>
}, signal: AbortSignal): Promise<Record<string, string> | null> {
  if (typeof input.scope !== "string" || !input.scope || input.scope.length > 1000 || !Array.isArray(input.definitions)) throw new Error("Invalid browser credential scope")
  const original = await readSessionSecrets(input.definitions, signal)
  const run = pending.then(async () => {
    signal.throwIfAborted()
    await browser.storage.local.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" })
    const saved = await browser.storage.local.get(STORAGE_KEY)
    const scopes = Object.assign(Object.create(null) as Record<string, CachedScope>, saved[STORAGE_KEY])
    const previous = scopes[input.scope]?.values ?? {}
    const values: Record<string, CachedSecret> = Object.assign(Object.create(null), previous)
    const secrets: Record<string, string> = Object.create(null)
    for (const definition of input.definitions) {
      const key = definition.key
      const current = original[key]
      const locator = JSON.stringify([definition.type, definition.origin, definition.itemKey])
      const entry = Object.hasOwn(previous, key) ? previous[key] : undefined
      const cached = entry?.locator === locator ? entry : undefined
      delete values[key]
      // A changed website value invalidates a refreshed override. Closing its
      // tab does not discard a still-valid extension cache, including across browser restarts.
      const value = definition.cache !== false && cached && (current === undefined || current === cached.original) ? cached.value : current
      const update = input.updates && Object.hasOwn(input.updates, key) ? input.updates[key] : undefined
      const resolved = definition.cache !== false && typeof update === "string" ? update : value
      if (resolved) {
        if (resolved.length > 65536) throw new Error("Browser credential exceeds 64 KiB")
        secrets[key] = resolved
        if (definition.cache !== false) values[key] = { value: resolved, original: current === undefined ? cached?.original : current, locator }
      }
    }
    if (Object.keys(values).length) scopes[input.scope] = { updatedAt: Date.now(), values }
    else delete scopes[input.scope]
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
