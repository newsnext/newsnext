import type { createJSONStorage } from "jotai/vanilla/utils"
import { getDaemonBackend } from "@/lib/daemon"

type SyncStorage<Value> = ReturnType<typeof createJSONStorage<Value>>
interface StorageOptions<Value> {
  key: string
  normalize: (value: unknown) => Value
}
export function createLocalStorage<Value>(options: StorageOptions<Value>): SyncStorage<Value> {
  const origin = getDaemonBackend()
  const storageKey = origin === location.origin ? options.key : `${options.key}:${origin}`
  function read(serialized = localStorage.getItem(storageKey)): Value {
    return options.normalize(parseJson(serialized))
  }
  return {
    getItem: () => read(),
    setItem: (_key, value) => {
      const normalized = options.normalize(value)
      localStorage.setItem(storageKey, JSON.stringify(normalized))
    },
    removeItem: () => localStorage.removeItem(storageKey),
    subscribe: (_key, callback) => {
      const handleStorage = (event: StorageEvent): void => {
        if (event.storageArea === localStorage && event.key === storageKey) {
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
