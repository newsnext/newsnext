import type { SchemaObject, ValidateFunction } from "ajv"
import type { Static, TSchema } from "typebox"
import type { JsonObject } from "./identity.ts"
import { readFile } from "node:fs/promises"
import addFormats from "ajv-formats"
import { Ajv2020 } from "ajv/dist/2020.js"
import { parseNativeValue } from "../vendor/native-protocol.ts"
import { assetPath } from "./config.ts"
import { invalid } from "./errors.ts"

const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: true })
addFormats.default(ajv)
const validators = new Map<string, ValidateFunction>()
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
export async function validateManifest(kind: "plugin" | "action" | "insight", value: unknown): Promise<void> {
  let validator = validators.get(`manifest:${kind}`)
  if (!validator) {
    validator = ajv.compile(JSON.parse(await readFile(assetPath(`schemas/${kind}.json`), "utf8")))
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
export const retainedSchema = shape({ fetchProtected: boolean, fetchedAt: uint, params: object, result: shape({ items: { type: "array", items: { type: "object", required: ["url"], properties: { url: str } } }, metadata: {}, source: shape({ id: str, version: uint, metadata: {} }, ["id", "version"], true) }, ["items", "source"], true) }, ["fetchProtected", "fetchedAt", "params", "result"], true)

export function parseNative<T extends TSchema>(schema: T, value: unknown): Static<T> {
  try {
    return parseNativeValue(schema, value)
  } catch (error) {
    return invalid(error instanceof Error ? error.message : "Invalid native protocol value")
  }
}
