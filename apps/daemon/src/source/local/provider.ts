import type { ProviderConfig } from "@newsnext/sdk/source"
import type { ProviderValue, SourceFunctionKind } from "@newsnext/source-engine/definition"
import { functionSlot, mapProviderDefinition } from "@newsnext/source-engine/definition"

export interface LocalFunctionReference {
  $sourceFunction: string
  kind: SourceFunctionKind
}
export interface LocalFunction {
  kind: SourceFunctionKind
  source?: string
  invoke: (...args: unknown[]) => unknown
}

/** Transport author definitions, not compiled Sources. Functions stay in the module host. */
export function serializeLocalProvider(value: unknown): { provider: ProviderValue, functions: Map<string, LocalFunction> } {
  const functions = new Map<string, LocalFunction>()
  const provider = mapProviderDefinition(value, (callback, path, slot) => {
    const id = JSON.stringify(path)
    functions.set(id, { ...slot, invoke: callback as LocalFunction["invoke"] })
    return { $sourceFunction: id, kind: slot.kind }
  })
  return { provider, functions }
}

/** Restore only supported callbacks; the daemon's Provider resolver validates the definition. */
export function bindLocalProvider(value: unknown, bind: (reference: LocalFunctionReference, source?: string) => (...args: never[]) => unknown): ProviderConfig {
  function visit(input: unknown, path: string[]): unknown {
    if (path.length > 32) throw new TypeError("Provider nesting exceeds 32 levels")
    if (!input || typeof input !== "object") return input
    if (Array.isArray(input)) return input.map((child, index) => visit(child, [...path, String(index)]))
    if ("$sourceFunction" in input) {
      const slot = functionSlot(path)
      if (!slot || !("kind" in input) || input.kind !== slot.kind || input.$sourceFunction !== JSON.stringify(path) || Object.keys(input).length !== 2) {
        throw new TypeError(`Invalid Source function reference at ${path.join(".")}`)
      }
      return bind({ $sourceFunction: input.$sourceFunction, kind: slot.kind }, slot.source)
    }
    return Object.fromEntries(Object.entries(input).map(([key, child]) => {
      if (["__proto__", "constructor", "prototype"].includes(key)) throw new TypeError(`Reserved Source key: ${key}`)
      return [key, visit(child, [...path, key])]
    }))
  }
  return visit(value, []) as ProviderConfig
}
