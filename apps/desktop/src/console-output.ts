const MAX_TEXT_LENGTH = 4096
const MAX_OBJECTS = 40
const MAX_DEPTH = 3
const LEVELS = ["debug", "log", "info", "warn", "error"] as const

function truncate(value: string): string {
  return value.length > MAX_TEXT_LENGTH ? `${value.slice(0, MAX_TEXT_LENGTH)}… [truncated]` : value
}

function nodeSummary(value: Node): string {
  if (value.nodeType === 1) {
    const element = value as Element
    return truncate(`<${element.localName}${element.id ? `#${element.id}` : ""}>`)
  }
  return `[${value.nodeName}]`
}

/** Native console forwarding must never walk DOM nodes and their React fibers. */
export function summarizeConsoleValue(value: unknown): unknown {
  if (typeof value === "string") return truncate(value)
  if (value === null || typeof value !== "object") return value
  if (value instanceof Error) return truncate(value.stack || `${value.name}: ${value.message}`)
  if (typeof Node !== "undefined" && value instanceof Node) return nodeSummary(value)

  const seen = new WeakSet<object>()
  const depths = new WeakMap<object, number>()
  let objects = 0
  try {
    const text = JSON.stringify(value, function (this: object, _key, nested: unknown) {
      if (typeof nested === "string") return truncate(nested)
      if (typeof nested === "bigint") return `${nested}n`
      if (nested instanceof Error) return truncate(nested.stack || `${nested.name}: ${nested.message}`)
      if (typeof Node !== "undefined" && nested instanceof Node) return nodeSummary(nested)
      if (nested && typeof nested === "object") {
        if (seen.has(nested)) return "[Circular]"
        const depth = (depths.get(this) ?? 0) + 1
        if (depth > MAX_DEPTH || ++objects > MAX_OBJECTS) return "[truncated]"
        seen.add(nested)
        depths.set(nested, depth)
      }
      return nested
    })
    return text === undefined ? "[Unprintable object]" : truncate(text)
  } catch {
    return "[Unprintable object]"
  }
}

export function installConsoleSummaries(target: Pick<Console, typeof LEVELS[number]>): void {
  for (const level of LEVELS) {
    const original = target[level]
    target[level] = (...args: unknown[]) => original.apply(target, args.map(summarizeConsoleValue))
  }
}
