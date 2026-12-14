import type { Static, TProperties, TSchema } from "typebox"
import { browserSchema } from "@newsnext/sdk/models"
import * as Type from "typebox"
import * as Value from "typebox/value"

/** Increment for breaking wire changes. */
export { PROTOCOL_VERSION } from "./protocol-version"

const text = Type.String()
const id = Type.String({ minLength: 1 })
const uint = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })
const record = Type.Record(text, Type.Unknown())
const object = <T extends TProperties>(properties: T) => Type.Object(properties, { additionalProperties: false })

/** The browser extension owns environment operations only. */
export const browserOperationSchema = object({
  name: Type.Union([Type.Literal("browser.fetch"), Type.Literal("browser.rules"), Type.Literal("browser.secrets"), Type.Literal("browser.radar"), Type.Literal("browser.identify"), Type.Literal("browser.openLogin"), Type.Literal("browser.readPage")]),
  input: record,
})
export const nativeHelloSchema = object({ type: Type.Literal("hello"), protocolVersion: uint, browser: browserSchema })
export const browserRegisterSchema = object({ type: Type.Literal("register"), protocolVersion: uint, browser: browserSchema })
export const hostToExtensionSchema = Type.Union([
  object({
    type: Type.Literal("ready"),
    protocolVersion: uint,
    daemonVersion: text,
    url: text,
    ticket: id,
  }),
  object({ type: Type.Literal("error"), code: text, message: text }),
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
  return parseNativeValue(hostToExtensionSchema, value)
}
export type HostToExtension = Static<typeof hostToExtensionSchema>

export type BrowserOperation = Static<typeof browserOperationSchema>
