import type { Static } from "typebox"
import * as Type from "typebox"
import { identifier, nonBlank, strictObject } from "../schemas/common"
import { widgetParamsDefinition } from "../schemas/params"
import { widgetColor, widgetHeight, widgetLiveCardView, widgetTriggersDefinition, widgetWidth } from "../schemas/widget"

const text = Type.String()
const uint = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })

export const widgetCatalogEntrySchema = strictObject({
  usesBoard: Type.Optional(Type.Boolean()),
  usesBrowser: Type.Optional(Type.Boolean()),
  icon: Type.Optional(text),
  id: identifier(),
  title: nonBlank(),
  color: widgetColor,
  width: widgetWidth,
  height: widgetHeight,
  minWidth: widgetWidth,
  minHeight: widgetHeight,
  /** Root-relative entry path for custom views. Built-in views use `view`. */
  url: Type.Optional(text),
  view: Type.Optional(widgetLiveCardView),
  params: widgetParamsDefinition,
  dataRevision: text,
  /** Fingerprint of the custom entry document or built-in view definition. */
  viewRevision: text,
  /** False when the Widget has no loader. */
  hasData: Type.Boolean(),
  on: Type.Optional(widgetTriggersDefinition),
})
const logLevelSchema = Type.Union([Type.Literal("error"), Type.Literal("warn"), Type.Literal("info")])
export const logEntrySchema = strictObject({ id: uint, timestamp: text, level: logLevelSchema, target: text, message: text })
export const logsSetLevelParamsSchema = strictObject({ level: Type.Union([Type.Literal("off"), Type.Literal("info"), Type.Literal("warn"), Type.Literal("error")]) })
export type WidgetCatalogEntry = Static<typeof widgetCatalogEntrySchema>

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
