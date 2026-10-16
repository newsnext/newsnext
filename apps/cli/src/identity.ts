import { Buffer } from "node:buffer"
import { createHash, randomInt } from "node:crypto"

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
export interface JsonObject { [key: string]: Json }

// Build JSON text directly: JS object enumeration reorders numeric-looking keys.
// Sorting encoded keys matches serde_json's UTF-8 BTreeMap ordering.
export function canonicalJson(value: Json): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))).map(key => `${JSON.stringify(key)}:${canonicalJson(value[key]!)}`).join(",")}}`
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("JSON numbers must be finite")
    if (Number.isInteger(value) && !Number.isSafeInteger(value)) throw new Error("JSON integers must be within the JavaScript safe integer range")
    // serde_json's Ryu formatter switches to exponent form below 1e-5.
    if (value !== 0 && Math.abs(value) < 1e-5) return value.toExponential()
  }
  return JSON.stringify(value)
}
export function fingerprint(domain: string, value: Json): string {
  return createHash("sha256").update(domain).update("\0").update(canonicalJson(value)).digest("hex")
}
// Preserve numeric tokens in existing serde_json-authored database values.
class NumericToken {
  text: string
  constructor(text: string) {
    this.text = text
  }
}
function parseStored(json: string): unknown {
  const parse = JSON.parse as (text: string, reviver: (key: string, value: unknown, context: { source?: string }) => unknown) => unknown
  return parse(json, (_key, value, context) => typeof value === "number" ? new NumericToken(context.source!) : value)
}
function encodeStored(value: unknown): string {
  if (value instanceof NumericToken) return value.text
  if (Array.isArray(value)) return `[${value.map(encodeStored).join(",")}]`
  if (value !== null && typeof value === "object") {
    const object = value as Record<string, unknown>
    return `{${Object.keys(object).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))).map(key => `${JSON.stringify(key)}:${encodeStored(object[key])}`).join(",")}}`
  }
  return JSON.stringify(value)
}
export function storedJsonFields(json: string): Record<string, string> {
  const object = parseStored(json) as Record<string, unknown>
  if (!object || typeof object !== "object" || Array.isArray(object) || object instanceof NumericToken) throw new Error("Stored content must be an object")
  const fields: Record<string, string> = Object.create(null)
  for (const key of Object.keys(object)) fields[key] = encodeStored(object[key])
  return fields
}
export function fingerprintStoredJson(domain: string, json: string): string {
  // Existing canonical JSON only; integer and float tokens stay distinct.
  return createHash("sha256").update(domain).update("\0").update(encodeStored(parseStored(json))).digest("hex")
}
export function sourceRequestKey(workerId: string, sourceId: string, params: Json): string {
  return `request:${fingerprint("source-request", [workerId, sourceId, params])}`
}
export function createId(): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
  return Array.from({ length: 16 }, () => alphabet[randomInt(alphabet.length)]).join("")
}
export function safeInteger(value: unknown, field: string, minimum = 0): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum) throw new Error(`${field} must be a safe integer >= ${minimum}`)
  return value
}
