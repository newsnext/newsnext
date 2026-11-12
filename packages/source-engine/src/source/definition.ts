import { FEED_LIMITS } from "../limits"

type SourceValue = null | boolean | number | string | SourceValue[] | { [key: string]: SourceValue }

/** Check static definitions before schema validation, including cycles and budgets. */
export function normalizeSourceManifest(value: unknown): SourceValue {
  const ancestors = new Set<object>()
  function visit(input: unknown, path: string[]): SourceValue {
    if (path.length > 32) throw new TypeError("Source nesting exceeds 32 levels")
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
        if (["__proto__", "constructor", "prototype"].includes(key)) throw new TypeError(`Reserved Feed key: ${key}`)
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
