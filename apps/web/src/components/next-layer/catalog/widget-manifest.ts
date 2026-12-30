import type { FeedParamSchemaMap, LiveCardsSelection, WidgetCatalogEntry } from "@newsnext/sdk/models"

export interface LocalWidgetManifest extends Omit<WidgetCatalogEntry, "params"> {
  params?: FeedParamSchemaMap
  cardParams?: Record<string, { title: string, default: LiveCardsSelection }>
}

/** The daemon validates manifests. The browser owns the URL boundary and form model. */
export function parseWidgetCatalog(entries: readonly WidgetCatalogEntry[], serverOrigin: string): LocalWidgetManifest[] {
  const origin = new URL(serverOrigin).origin
  return entries.filter(entry => entry.view !== undefined || entry.url !== undefined).map(({ id, icon, url, view, params, ...entry }) => {
    if (!isIdentifier(id)) throw new Error("Invalid Widget ID")
    const base = `/widgets/${id}/`
    const image = icon ? new URL(icon, origin) : undefined
    if (image && (image.origin !== origin || !image.pathname.startsWith(base))) throw new Error("Invalid Widget icon")
    if (!view && url !== `${base}index.html`) throw new Error(`Widget '${id}' has an invalid entry path`)
    if (view && url !== undefined) throw new Error("Built-in Widget UI must not declare an entry path")

    const ordinary: FeedParamSchemaMap = Object.create(null)
    const cardParams: NonNullable<LocalWidgetManifest["cardParams"]> = Object.create(null)
    for (const [name, param] of Object.entries(params)) {
      if (param.type === "liveCards") cardParams[name] = { title: param.title, default: param.default }
      else ordinary[name] = param
    }
    return {
      ...entry,
      id,
      ...(image && { icon: image.href }),
      ...(view ? { view } : { url: new URL(`${base}index.html`, origin).href }),
      ...(Object.keys(cardParams).length && { cardParams }),
      ...(Object.keys(ordinary).length && { params: ordinary }),
    }
  })
}

export function isLiveCardsSelection(value: unknown): value is LiveCardsSelection {
  return isRecord(value) && (value.type === "board"
    || (value.type === "cards" && Array.isArray(value.cardIds) && value.cardIds.every(isIdentifier)))
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}
function isIdentifier(value: unknown): value is string {
  return typeof value === "string" && /^[\w-]+$/.test(value)
}
