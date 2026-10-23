import { FEED_LIMITS } from "../core/limits"

export type FeedFunctionKind = "load" | "request"
export type SourceValue = null | boolean | number | string | SourceValue[] | { [key: string]: SourceValue }
export interface FeedFunctionSlot { kind: FeedFunctionKind, feed?: string }

export function functionSlot(path: string[]): FeedFunctionSlot | undefined {
  const [root, feed, loader, slot] = path
  const key = root === "defaults" && path.length === 3 && feed === "loader"
    ? loader
    : root === "feeds" && path.length === 4 && loader === "loader" ? slot : undefined
  if (key !== "load" && key !== "request") return undefined
  return { kind: key, ...(root === "feeds" ? { feed } : {}) }
}

/** Validate author definitions while mapping the supported function slots. */
export function mapSourceDefinition(value: unknown, mapFunction: (callback: (...args: never[]) => unknown, path: string[], slot: FeedFunctionSlot) => SourceValue): SourceValue {
  const ancestors = new Set<object>()
  function visit(input: unknown, path: string[]): SourceValue {
    if (path.length > 32) throw new TypeError("Source nesting exceeds 32 levels")
    if (typeof input === "function") {
      const slot = functionSlot(path)
      if (!slot) throw new TypeError(`Unsupported Feed function at ${path.join(".")}`)
      return mapFunction(input as (...args: never[]) => unknown, path, slot)
    }
    if (input === null || typeof input === "string" || typeof input === "boolean") return input
    if (typeof input === "number" && Number.isFinite(input)) return input
    if (!input || typeof input !== "object" || ancestors.has(input)) throw new TypeError(`Non-serializable Feed value at ${path.join(".")}`)
    ancestors.add(input)
    try {
      if (Array.isArray(input)) return input.map((item, index) => visit(item, [...path, String(index)]))
      if (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null) {
        throw new TypeError(`Non-serializable Feed object at ${path.join(".")}`)
      }
      return Object.fromEntries(Object.entries(input).filter(([, child]) => child !== undefined).map(([key, child]) => {
        if (["__proto__", "constructor", "prototype", "$feedFunction"].includes(key)) throw new TypeError(`Reserved Feed key: ${key}`)
        return [key, visit(child, [...path, key])]
      }))
    } finally {
      ancestors.delete(input)
    }
  }
  const source = visit(value, [])
  if (!source || Array.isArray(source) || typeof source !== "object" || !source.feeds || Array.isArray(source.feeds) || typeof source.feeds !== "object") {
    throw new TypeError("Source must define feeds")
  }
  const count = Object.keys(source.feeds).length
  if (!count || count > FEED_LIMITS.maxFeeds) throw new TypeError("Invalid Source feed count")
  if (new TextEncoder().encode(JSON.stringify(source)).length > FEED_LIMITS.maxBytes) throw new TypeError("Source exceeds 2 MiB")
  return source
}

export function validateSourceDefinition(value: unknown): void {
  mapSourceDefinition(value, (_callback, path, slot) => ({ $feedFunction: JSON.stringify(path), kind: slot.kind }))
}
