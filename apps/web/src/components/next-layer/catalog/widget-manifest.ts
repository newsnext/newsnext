import type { FeedParamSchemaMap, LiveCardsSelection, WidgetTriggers, WidgetWordCloudView } from "@newsnext/sdk/models"
import type { Color } from "@newsnext/shared/theme"
import { isThemeColor, MIN_WIDGET_WIDTH, parseWidgetWordCloudView } from "@newsnext/sdk/models"
import { validateFeedParamDefinitions } from "@newsnext/source-engine/params"
/** `widget.json.view` selector. Custom views explicitly declare an entry document. */
export type WidgetView = WidgetWordCloudView
/** Built-in LiveCard UI; `query` names the manifest query holding NewsItems. Omit `presentation` for auto timeline/list. */
  | {
    preset: "live-card"
    query?: string
    presentation?: "ranking" | "list"
  }
/** Validated Widget definition from the daemon catalog. Directory name is the Widget ID. */
export interface LocalWidgetManifest {
  /** Optional placement-scoped settings; same param schema as Feeds. */
  params?: FeedParamSchemaMap
  icon?: string
  cardParams?: Record<string, { title: string, default: LiveCardsSelection }>
  /** Named palette color; `slate` when omitted. */
  color: Color
  /** False when there is no loader; the shell hides refresh. */
  hasData: boolean
  usesBoard?: boolean
  on?: WidgetTriggers
  /** Footprint in half-LiveCard grid units (width 2–4, defaults 2). */
  height: number
  id: string
  minHeight: number
  minWidth: number
  title: string
  /** Entry document URL; only custom views declare one. */
  url?: string
  view?: WidgetView
  /** Data-pipeline fingerprint; view fingerprint remounts the placed frame. */
  dataRevision: string
  viewRevision: string
  dataFiles: string[]
  width: number
}
/** The catalog the daemon publishes, or the reason its definitions cannot be rendered. */
export interface WidgetCatalog {
  error?: string
  widgets: LocalWidgetManifest[]
}
/** Validates the catalog returned by the daemon HTTP API. */
export function parseWidgetCatalog(value: unknown, serverOrigin: string | undefined): LocalWidgetManifest[] {
  if (!serverOrigin)
    return []
  if (!Array.isArray(value))
    throw new TypeError("The daemon returned an invalid Widget catalog")
  const expectedOrigin = new URL(serverOrigin).origin
  const ids = new Set<string>()
  return value.flatMap((candidate) => {
    if (!isRecord(candidate) || typeof candidate.hasView !== "boolean")
      throw new TypeError("Invalid Widget view flag")
    if (!candidate.hasView)
      return []
    if (!isRecord(candidate)
      || (candidate.color !== undefined && !isThemeColor(candidate.color))
      || !isIdentifier(candidate.id)
      || !isNonEmptyString(candidate.title)
      || !isGridSize(candidate.width, 12)
      || !isGridSize(candidate.minWidth, candidate.width)
      || !isGridSize(candidate.height, 100)
      || !isGridSize(candidate.minHeight, candidate.height)) {
      throw new Error("The daemon returned an invalid Widget manifest")
    }
    if (ids.has(candidate.id))
      throw new Error(`Duplicate widget ID '${candidate.id}'`)
    ids.add(candidate.id)
    const cardParams: NonNullable<LocalWidgetManifest["cardParams"]> = Object.create(null)
    const ordinary = isRecord(candidate.params)
      ? Object.fromEntries(Object.entries(candidate.params).filter(([name, def]) => {
          if (!isRecord(def) || def.type !== "liveCards") return true
          const rule = def.default
          if (!isNonEmptyString(def.title) || !isRecord(rule) || !(rule.type === "board" || (rule.type === "cards" && Array.isArray(rule.cardIds) && rule.cardIds.every(isIdentifier)))) throw new Error("Invalid LiveCards parameter")
          cardParams[name] = { title: def.title, default: rule as LiveCardsSelection }
          return false
        }))
      : candidate.params
    validateFeedParamDefinitions(ordinary, `Widget ${candidate.id}.params`)
    const params = ordinary as FeedParamSchemaMap | undefined
    const icon = typeof candidate.icon === "string" ? new URL(candidate.icon, expectedOrigin) : undefined
    if (icon && (icon.origin !== expectedOrigin || !icon.pathname.startsWith(`/widgets/${candidate.id}/`))) throw new Error("Invalid Widget icon")
    const ui = parseWidgetView(candidate.view)
    let url: URL | undefined
    if (ui === undefined) {
      if (typeof candidate.url !== "string")
        throw new TypeError("Custom Widget UI requires an entry URL")
      url = new URL(candidate.url)
      if (url.origin !== expectedOrigin || (!url.pathname.startsWith(`/widgets/${candidate.id}/`) || !url.pathname.endsWith(".html"))) {
        throw new Error(`Widget '${candidate.id}' has an invalid entry URL`)
      }
    } else if (candidate.url !== undefined) {
      throw new Error("Built-in Widget UI must not declare an entry URL")
    }
    const dataRevision = candidate.dataRevision
    if (typeof dataRevision !== "string")
      throw new TypeError("Invalid Widget data revision")
    const viewRevision = candidate.viewRevision
    if (typeof viewRevision !== "string")
      throw new TypeError("Invalid Widget view revision")
    const dataFiles = candidate.dataFiles
    if (!Array.isArray(dataFiles) || !dataFiles.every(isNonEmptyString))
      throw new Error("Invalid Widget data files")
    const hasData = candidate.hasData
    if (typeof hasData !== "boolean")
      throw new TypeError("Invalid Widget data flag")
    return [{
      ...(icon ? { icon: icon.href } : {}),
      ...(Object.keys(cardParams).length ? { cardParams } : {}),
      ...(params ? { params } : {}),
      dataFiles,
      dataRevision,
      viewRevision,
      hasData,
      ...(candidate.usesBoard === true ? { usesBoard: true } : {}),
      on: candidate.on as WidgetTriggers | undefined,
      color: candidate.color ?? "slate",
      height: candidate.height,
      id: candidate.id,
      minHeight: candidate.minHeight,
      minWidth: Math.max(MIN_WIDGET_WIDTH, candidate.minWidth),
      title: candidate.title,
      url: url?.href,
      view: ui,
      width: Math.max(MIN_WIDGET_WIDTH, candidate.width),
    }]
  })
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}
function isIdentifier(value: unknown): value is string {
  return typeof value === "string" && /^[\w-]+$/.test(value)
}
function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0
}
function isGridSize(value: unknown, maximum: number): value is number {
  return Number.isInteger(value) && Number(value) > 0 && Number(value) <= maximum
}
export function parseWidgetView(value: unknown): WidgetView | undefined {
  if (value === undefined)
    return undefined
  if (isRecord(value) && value.preset === "word-cloud")
    return parseWidgetWordCloudView(value)
  if (isRecord(value) && value.preset === "live-card" && (value.query === undefined || isIdentifier(value.query))
    && (value.presentation === undefined || value.presentation === "ranking" || value.presentation === "list")
    && Object.keys(value).every(key => key === "preset" || key === "query" || key === "presentation")) {
    return {
      preset: "live-card",
      query: value.query,
      ...(value.presentation === undefined ? {} : { presentation: value.presentation }),
    }
  }
  throw new Error("Invalid Widget UI")
}
