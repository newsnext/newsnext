import { Buffer } from "node:buffer"
import { createHash, randomInt } from "node:crypto"

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
export interface JsonObject { [key: string]: Json }

// Build JSON text directly: JS object enumeration reorders numeric-looking keys.
// Sort keys by their UTF-8 encoding for deterministic fingerprints.
export function canonicalJson(value: Json): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))).map(key => `${JSON.stringify(key)}:${canonicalJson(value[key]!)}`).join(",")}}`
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("JSON numbers must be finite")
    if (Number.isInteger(value) && !Number.isSafeInteger(value)) throw new Error("JSON integers must be within the JavaScript safe integer range")
    // Keep the canonical numeric representation stable across storage and live data.
    if (value !== 0 && Math.abs(value) < 1e-5) return value.toExponential()
  }
  return JSON.stringify(value)
}
export function fingerprint(domain: string, value: Json): string {
  return createHash("sha256").update(domain).update("\0").update(canonicalJson(value)).digest("hex")
}
/** Storage preserves presentation order; only fingerprints sort object keys. */
export function serializeJson(value: Json): string {
  return JSON.stringify(value, (_key, entry) => {
    if (typeof entry === "number") canonicalJson(entry)
    return entry
  })
}
export function storedJsonFields(json: string): Record<string, string> {
  const object = JSON.parse(json) as JsonObject
  if (!object || typeof object !== "object" || Array.isArray(object)) throw new Error("Stored content must be an object")
  const fields: Record<string, string> = Object.create(null)
  for (const key of Object.keys(object)) {
    const value = object[key]!
    fields[key] = canonicalJson(key === "info" && value && typeof value === "object" && !Array.isArray(value) ? Object.entries(value) : value)
  }
  return fields
}
export function fingerprintStoredJson(domain: string, json: string): string {
  return fingerprint(domain, JSON.parse(json) as Json)
}
export function feedRequestKey(historyScopeId: string, feedId: string, params: Json): string {
  return `request:${fingerprint("feed-request", [historyScopeId, feedId, params])}`
}
export function createId(): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
  return Array.from({ length: 16 }, () => alphabet[randomInt(alphabet.length)]).join("")
}
export function safeInteger(value: unknown, field: string, minimum = 0): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum) throw new Error(`${field} must be a safe integer >= ${minimum}`)
  return value
}
