import type { SourceConfig } from "@newsnext/sdk/source"
import type { FeedFunctionKind, SourceValue } from "@newsnext/source-engine/definition"
import { functionSlot, mapSourceDefinition } from "@newsnext/source-engine/definition"

export interface LocalFunctionReference {
  $feedFunction: string
  kind: FeedFunctionKind
}
export interface LocalFunction {
  kind: FeedFunctionKind
  feed?: string
  invoke: (...args: unknown[]) => unknown
}

/** Transport author definitions, not compiled Feeds. Functions stay in the module host. */
export function serializeLocalSource(value: unknown): { source: SourceValue, functions: Map<string, LocalFunction> } {
  const functions = new Map<string, LocalFunction>()
  const source = mapSourceDefinition(value, (callback, path, slot) => {
    const id = JSON.stringify(path)
    functions.set(id, { ...slot, invoke: callback as LocalFunction["invoke"] })
    return { $feedFunction: id, kind: slot.kind }
  })
  return { source, functions }
}

/** Restore only supported callbacks; the daemon's Source resolver validates the definition. */
export function bindLocalSource(value: unknown, bind: (reference: LocalFunctionReference, source?: string) => (...args: never[]) => unknown): SourceConfig {
  function visit(input: unknown, path: string[]): unknown {
    if (path.length > 32) throw new TypeError("Source nesting exceeds 32 levels")
    if (!input || typeof input !== "object") return input
    if (Array.isArray(input)) return input.map((child, index) => visit(child, [...path, String(index)]))
    if ("$feedFunction" in input) {
      const slot = functionSlot(path)
      if (!slot || !("kind" in input) || input.kind !== slot.kind || input.$feedFunction !== JSON.stringify(path) || Object.keys(input).length !== 2) {
        throw new TypeError(`Invalid Feed function reference at ${path.join(".")}`)
      }
      return bind({ $feedFunction: input.$feedFunction, kind: slot.kind }, slot.feed)
    }
    return Object.fromEntries(Object.entries(input).map(([key, child]) => {
      if (["__proto__", "constructor", "prototype"].includes(key)) throw new TypeError(`Reserved Feed key: ${key}`)
      return [key, visit(child, [...path, key])]
    }))
  }
  return visit(value, []) as SourceConfig
}
