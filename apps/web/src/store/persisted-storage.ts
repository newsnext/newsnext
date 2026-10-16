import type { createJSONStorage } from "jotai/vanilla/utils"
import { connectDaemonEvents, daemonCall, daemonEvents } from "@/lib/daemon"

type SyncStorage<Value> = ReturnType<typeof createJSONStorage<Value>>
interface ExtensionStorageOptions<Value> {
  defaultValue: () => Value
  key: string
  normalize: (value: unknown) => Value
  onValue?: (value: Value) => void
  readOnly?: boolean
}
interface InitializableStorage<Value> extends SyncStorage<Value> {
  initialize: () => Promise<void>
}
export function createDaemonStorage<Value>(options: ExtensionStorageOptions<Value>): InitializableStorage<Value> {
  let value = options.normalize(options.defaultValue())
  let initialized = false
  const subscribers = new Set<(value: Value) => void>()
  function update(nextValue: unknown): Value {
    value = options.normalize(nextValue)
    options.onValue?.(value)
    return value
  }
  const handleStorageChange = (event: Event): void => {
    const changes = (event as CustomEvent<Record<string, unknown>>).detail
    if (!(options.key in changes))
      return
    const nextValue = update(changes[options.key])
    for (const subscriber of subscribers)
      subscriber(nextValue)
  }
  const refresh = (): void => {
    void daemonCall<Record<string, unknown>>("app.state").then(values => handleStorageChange(new CustomEvent("state", { detail: values }))).catch(console.error)
  }
  return {
    getItem: () => value,
    setItem: (_key, nextValue) => {
      const normalized = update(nextValue)
      if (!options.readOnly) {
        void daemonCall("app.settings", { key: options.key, value: normalized }).catch(() => undefined)
      }
    },
    removeItem: () => {
      update(undefined)
      if (!options.readOnly) {
        void daemonCall("app.settings", { key: options.key }).catch(() => undefined)
      }
    },
    subscribe: (_key, callback) => {
      subscribers.add(callback)
      return () => subscribers.delete(callback)
    },
    initialize: async () => {
      if (!initialized) {
        initialized = true
        connectDaemonEvents()
        daemonEvents.addEventListener("state", handleStorageChange)
        daemonEvents.addEventListener("reconnected", refresh)
      }
      const stored = await daemonCall<Record<string, unknown>>("app.state")
      const canonical = stored[options.key]
      if (canonical !== undefined) {
        const normalized = update(canonical)
        // Rewrite normalized value so repaired payloads converge across readers.
        if (!options.readOnly && JSON.stringify(normalized) !== JSON.stringify(canonical)) {
          await daemonCall("app.settings", { key: options.key, value: normalized })
        }
      }
    },
  }
}
export function createLocalStorage<Value>(options: ExtensionStorageOptions<Value>): SyncStorage<Value> {
  function read(serialized = localStorage.getItem(options.key)): Value {
    const value = options.normalize(parseJson(serialized))
    options.onValue?.(value)
    return value
  }
  return {
    getItem: () => read(),
    setItem: (_key, value) => {
      const normalized = options.normalize(value)
      localStorage.setItem(options.key, JSON.stringify(normalized))
      options.onValue?.(normalized)
    },
    removeItem: () => localStorage.removeItem(options.key),
    subscribe: (_key, callback) => {
      const handleStorage = (event: StorageEvent): void => {
        if (event.storageArea === localStorage && event.key === options.key) {
          callback(read(event.newValue))
        }
      }
      window.addEventListener("storage", handleStorage)
      return () => window.removeEventListener("storage", handleStorage)
    },
  }
}
function parseJson(value: string | null): unknown {
  if (value === null)
    return undefined
  try {
    return JSON.parse(value)
  } catch {
    return undefined
  }
}
