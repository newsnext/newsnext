import type { Static, TProperties, TSchema } from "typebox"
import { browserSchema, logsSchema, longTaskProgressSchema } from "@newsnext/sdk/models"
import Type from "typebox"
import Value from "typebox/value"

/** Increment for breaking wire changes; negotiate additive features through capabilities. */
export { PROTOCOL_VERSION } from "./protocol-version"

const text = Type.String()
const id = Type.String({ minLength: 1 })
const uint = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })
const positive = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER })
const record = Type.Record(text, Type.Unknown())
const nullable = <T extends TSchema>(schema: T) => Type.Union([schema, Type.Null()])
const object = <T extends TProperties>(properties: T) => Type.Object(properties, { additionalProperties: false })
// Responses may add fields without breaking peers using the same protocol version.
const response = <T extends TProperties>(properties: T) => Type.Object(properties, { additionalProperties: true })

/** The browser extension owns environment operations only. */
export const browserOperationSchema = object({
  name: Type.Union([Type.Literal("browser.fetch"), Type.Literal("browser.rules"), Type.Literal("browser.secrets"), Type.Literal("browser.radar"), Type.Literal("browser.identify")]),
  input: record,
})
const rpc = object({ type: Type.Literal("rpc"), message: Type.Unknown() })
export const nativeHelloSchema = object({ type: Type.Literal("hello"), protocolVersion: uint, browser: browserSchema })
export const browserRegisterSchema = object({ type: Type.Literal("register"), protocolVersion: uint, browser: browserSchema })
export const extensionToHostSchema = Type.Union([rpc, nativeHelloSchema])
export const nativeChunkSchema = object({ type: Type.Literal("chunk"), transferId: id, index: uint, total: Type.Integer({ minimum: 1, maximum: 256 }), data: text })
export const hostToExtensionSchema = Type.Union([
  response({ type: Type.Literal("initializing"), protocolVersion: uint, daemonVersion: text, pid: positive, progress: nullable(longTaskProgressSchema), logs: logsSchema }),
  rpc,
  nativeChunkSchema,
  response({
    type: Type.Literal("ready"),
    protocolVersion: uint,
    daemonVersion: text,
  }),
  response({ type: Type.Literal("error"), requestId: nullable(text), code: Type.Optional(text), message: text }),
])
/** Validate wire data without coercion or defaults. Relational/domain checks remain with their owner. */
export function parseNativeValue<T extends TSchema>(schema: T, value: unknown): Static<T> {
  if (!Value.Check(schema, value)) {
    const issue = Value.Errors(schema, value)[0]
    throw new TypeError(`Invalid native protocol value${issue?.instancePath ?? ""}: ${issue?.message ?? "schema mismatch"}`)
  }
  return value
}

export function parseHostMessage(value: unknown): HostToExtension {
  const message = parseNativeValue(hostToExtensionSchema, value)
  if (message.type === "initializing" && message.progress && message.progress.completedSteps > message.progress.totalSteps) {
    throw new TypeError("Invalid native task progress: completed steps exceed total steps")
  }
  return message
}
export type ExtensionToHost = Static<typeof extensionToHostSchema>
export type HostToExtension = Static<typeof hostToExtensionSchema>

export type BrowserOperation = Static<typeof browserOperationSchema>
