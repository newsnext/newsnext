import type { SchemaObject, ValidateFunction } from "ajv"
import type { JsonObject } from "./identity.ts"
import { actionManifestSchema, insightManifestSchema, pluginManifestSchema } from "@newsnext/sdk/schemas"
import { LRUCache } from "@newsnext/shared/memory-cache"
import addFormats from "ajv-formats"
import { Ajv2020 } from "ajv/dist/2020.js"
import { invalid } from "./errors.ts"

const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: true })
addFormats.default(ajv)
const manifests = { action: actionManifestSchema, insight: insightManifestSchema, plugin: pluginManifestSchema }
const validators = new LRUCache<string, ValidateFunction>({ max: 256, dispose: validator => ajv.removeSchema(validator.schema) })
export const str = { type: "string", minLength: 1 }
export const uint = { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER }
export const strings = { type: "array", items: str }
export const object = { type: "object" }
export const boolean = { type: "boolean" }
export function shape(properties: Record<string, unknown>, required: string[] = [], additionalProperties = false): SchemaObject {
  return { type: "object", properties, required, additionalProperties }
}
export function parse<T>(name: string, schema: SchemaObject, value: unknown): T {
  let validator = validators.get(name)
  if (!validator) {
    validator = ajv.compile(schema)
    validators.set(name, validator)
  }
  if (!validator(value)) invalid(`${name}: ${ajv.errorsText(validator.errors)}`)
  return value as T
}
export function validateManifest(kind: "plugin" | "action" | "insight", value: unknown): void {
  let validator = validators.get(`manifest:${kind}`)
  if (!validator) {
    validator = ajv.compile(manifests[kind])
    validators.set(`manifest:${kind}`, validator)
  }
  if (!validator(value)) throw new Error(`Invalid ${kind}: ${ajv.errorsText(validator.errors)}`)
}
export function validateSchema(schema: unknown, value: unknown, name: string): void {
  if (!schema || typeof schema !== "object") throw new Error(`${name} must be a JSON Schema`)
  const validator = ajv.compile(schema)
  if (!validator(value)) throw new Error(`${name}: ${ajv.errorsText(validator.errors)}`)
}
export function record(value: unknown, name = "value"): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid(`${name} must be an object`)
  return value as JsonObject
}
export const retainedSchema = shape({ fetchProtected: boolean, fetchedAt: uint, params: object, result: shape({ items: { type: "array", items: { type: "object", required: ["url"], properties: { url: str } } }, metadata: {}, feed: shape({ id: str, version: uint, metadata: {} }, ["id", "version"], true) }, ["items", "feed"], true) }, ["fetchProtected", "fetchedAt", "params", "result"], true)
