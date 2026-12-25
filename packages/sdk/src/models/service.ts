import type { Static, TProperties } from "typebox"
import * as Type from "typebox"
import { widgetTriggersDefinition } from "../schemas/widget"

const text = Type.String()
const id = Type.String({ minLength: 1 })
const uint = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })
const positive = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER })
const strings = Type.Array(text)
const object = <T extends TProperties>(properties: T) => Type.Object(properties, { additionalProperties: false })
const response = <T extends TProperties>(properties: T) => Type.Object(properties, { additionalProperties: true })

export const longTaskProgressSchema = response({
  id: text,
  label: text,
  stage: text,
  completedSteps: uint,
  totalSteps: positive,
  startedAt: uint,
  elapsedMs: uint,
})
export const widgetCatalogEntrySchema = response({
  usesBoard: Type.Optional(Type.Boolean()),
  usesBrowser: Type.Optional(Type.Boolean()),
  icon: Type.Optional(text),
  id,
  title: text,
  color: text,
  width: positive,
  height: positive,
  minWidth: positive,
  minHeight: positive,
  /** Custom entry document served by the Web host; built-in views use `view`. */
  url: Type.Optional(text),
  view: Type.Optional(Type.Unknown()),
  params: Type.Unknown(),
  dataRevision: text,
  dataFiles: strings,
  /** Fingerprint of the custom entry document or built-in view definition. */
  viewRevision: text,
  /** False when the Widget has no loader. */
  hasData: Type.Boolean(),
  hasView: Type.Boolean(),
  on: Type.Optional(widgetTriggersDefinition),
})
export const widgetCatalogSchema = Type.Array(widgetCatalogEntrySchema)
export const logLevelSchema = Type.Union([Type.Literal("error"), Type.Literal("warn"), Type.Literal("info")])
export const logEntrySchema = response({ id: uint, timestamp: text, level: logLevelSchema, target: text, message: text })
export const logsSchema = Type.Array(logEntrySchema)
export const logsSetLevelParamsSchema = object({ level: Type.Union([Type.Literal("off"), Type.Literal("info"), Type.Literal("warn"), Type.Literal("error")]) })
export type LongTaskProgress = Static<typeof longTaskProgressSchema>
export type WidgetCatalogEntry = Static<typeof widgetCatalogEntrySchema>
export type LogLevel = Static<typeof logLevelSchema>
export type LogEntry = Static<typeof logEntrySchema>

export interface BrowserConnection {
  /** Stable connection ID assigned by the daemon. */
  id: string
  browser: string
  extensionVersion: string
  name?: string
}

export interface BrowserConnectionsStatus {
  browsers: (BrowserConnection & { connected: boolean })[]
  defaultBrowserConnectionId: string | null
  revision: string
  readonly: boolean
}
