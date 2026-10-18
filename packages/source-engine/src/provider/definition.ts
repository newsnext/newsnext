import { SOURCE_REGISTRY_LIMITS } from "../core/limits"

export type SourceFunctionKind = "load" | "request" | "annotation"
export type ProviderValue = null | boolean | number | string | ProviderValue[] | { [key: string]: ProviderValue }
export interface SourceFunctionSlot { kind: SourceFunctionKind, source?: string }

export function functionSlot(path: string[]): SourceFunctionSlot | undefined {
  const [root, source, loader, slot] = path
  const key = root === "defaults" && path.length === 3 && source === "loader"
    ? loader
    : root === "sources" && path.length === 4 && loader === "loader" ? slot : undefined
  if (key !== "load" && key !== "request" && key !== "annotation") return undefined
  return { kind: key, ...(root === "sources" ? { source } : {}) }
}

/** Validate author definitions while mapping the supported function slots. */
export function mapProviderDefinition(value: unknown, mapFunction: (callback: (...args: never[]) => unknown, path: string[], slot: SourceFunctionSlot) => ProviderValue): ProviderValue {
  const ancestors = new Set<object>()
  function visit(input: unknown, path: string[]): ProviderValue {
    if (path.length > 32) throw new TypeError("Provider nesting exceeds 32 levels")
    if (typeof input === "function") {
      const slot = functionSlot(path)
      if (!slot) throw new TypeError(`Unsupported Source function at ${path.join(".")}`)
      return mapFunction(input as (...args: never[]) => unknown, path, slot)
    }
    if (input === null || typeof input === "string" || typeof input === "boolean") return input
    if (typeof input === "number" && Number.isFinite(input)) return input
    if (!input || typeof input !== "object" || ancestors.has(input)) throw new TypeError(`Non-serializable Source value at ${path.join(".")}`)
    ancestors.add(input)
    try {
      if (Array.isArray(input)) return input.map((item, index) => visit(item, [...path, String(index)]))
      if (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null) {
        throw new TypeError(`Non-serializable Source object at ${path.join(".")}`)
      }
      return Object.fromEntries(Object.entries(input).filter(([, child]) => child !== undefined).map(([key, child]) => {
        if (["__proto__", "constructor", "prototype", "$sourceFunction"].includes(key)) throw new TypeError(`Reserved Source key: ${key}`)
        return [key, visit(child, [...path, key])]
      }))
    } finally {
      ancestors.delete(input)
    }
  }
  const provider = visit(value, [])
  if (!provider || Array.isArray(provider) || typeof provider !== "object" || !provider.sources || Array.isArray(provider.sources) || typeof provider.sources !== "object") {
    throw new TypeError("Provider must define sources")
  }
  const count = Object.keys(provider.sources).length
  if (!count || count > SOURCE_REGISTRY_LIMITS.maxSources) throw new TypeError("Invalid Provider Source count")
  if (new TextEncoder().encode(JSON.stringify(provider)).length > SOURCE_REGISTRY_LIMITS.maxBytes) throw new TypeError("Provider exceeds 2 MiB")
  return provider
}

export function validateProviderDefinition(value: unknown): void {
  mapProviderDefinition(value, (_callback, path, slot) => ({ $sourceFunction: JSON.stringify(path), kind: slot.kind }))
}
