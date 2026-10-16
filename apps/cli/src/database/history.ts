import type { SQL } from "drizzle-orm"
import type { Json, JsonObject } from "../identity.ts"
import type { Orm } from "./connection.ts"
import { Buffer } from "node:buffer"
import { and, asc, desc, eq, gt, gte, lt, lte, or, sql } from "drizzle-orm"
import { canonicalJson, createId, fingerprint, fingerprintStoredJson, safeInteger, sourceRequestKey, storedJsonFields } from "../identity.ts"
import * as t from "./tables.ts"

export type HistoryRequest
  = | { type: "datasets", cursor?: string, limit?: number, workerId?: string, providerId?: string, sourceId?: string, sourceVersion?: number }
    | { type: "observations", datasetId: string, cursor?: number, from?: number, to?: number, limit?: number }
    | { type: "get", datasetId: string, observedAt: number }
    | { type: "compare", datasetId: string, before: number, after: number }
export type HistoryResult<R extends HistoryRequest> = R extends { type: "datasets" } ? Awaited<ReturnType<typeof listDatasets>>
  : R extends { type: "observations" } ? Awaited<ReturnType<typeof listObservations>>
    : R extends { type: "get" } ? Awaited<ReturnType<typeof getObservation>>
      : Awaited<ReturnType<typeof compareObservations>>
export interface RetainedLoad {
  fetchedAt: number
  params: Json
  fetchProtected?: boolean
  result: { items: JsonObject[], metadata?: Json, source: { id: string, version: number, metadata?: Json } }
}
const complete = () => ({ complete: true, warnings: [] as string[] })
const pageSize = (limit = 50) => Math.min(250, Math.max(1, safeInteger(limit, "limit")))
function datasetValue(row: typeof t.datasets.$inferSelect) {
  const { paramsJson, ...rest } = row
  return { ...rest, params: JSON.parse(paramsJson) as Json }
}
const optionalJson = (value: string | null) => value === null ? undefined : JSON.parse(value) as Json
const storedFields = Symbol("storedFields")

export async function queryHistory(db: Orm, request: HistoryRequest) {
  switch (request.type) {
    case "datasets": return listDatasets(db, request)
    case "observations": return listObservations(db, request)
    case "get": return getObservation(db, request.datasetId, request.observedAt)
    case "compare": return compareObservations(db, request)
    default: throw new Error("Unknown history query type")
  }
}

async function listDatasets(db: Orm, request: Extract<HistoryRequest, { type: "datasets" }>) {
  const conditions: SQL[] = []
  for (const key of ["workerId", "providerId", "sourceId"] as const) {
    if (request[key] !== undefined) conditions.push(eq(t.datasets[key], request[key]))
  }
  if (request.sourceVersion !== undefined) conditions.push(eq(t.datasets.sourceVersion, safeInteger(request.sourceVersion, "sourceVersion")))
  if (request.cursor !== undefined) {
    const cursor = JSON.parse(request.cursor) as { lastObservedAt: number, id: string }
    const time = safeInteger(cursor.lastObservedAt, "cursor.lastObservedAt")
    if (typeof cursor.id !== "string") throw new Error("Invalid dataset cursor")
    conditions.push(or(lt(t.datasets.lastObservedAt, time), and(eq(t.datasets.lastObservedAt, time), gt(t.datasets.id, cursor.id)))!)
  }
  const limit = pageSize(request.limit)
  const rows = await db.select().from(t.datasets).where(and(...conditions)).orderBy(desc(t.datasets.lastObservedAt), asc(t.datasets.id)).limit(limit + 1)
  const hasMore = rows.length > limit
  const datasets = rows.slice(0, limit).map(datasetValue)
  const last = datasets.at(-1)
  return { datasets, hasMore, ...(hasMore && last ? { nextCursor: canonicalJson({ id: last.id, lastObservedAt: last.lastObservedAt }) } : {}) }
}

async function getDataset(db: Orm, id: string) {
  const row = await db.select().from(t.datasets).where(eq(t.datasets.id, id)).get()
  return row ? datasetValue(row) : undefined
}

async function listObservations(db: Orm, request: Extract<HistoryRequest, { type: "observations" }>) {
  const dataset = await getDataset(db, request.datasetId)
  if (!dataset) return { completeness: complete(), dataset: undefined, hasMore: false, nextCursor: undefined, observations: [] }
  const from = request.from === undefined ? 0 : safeInteger(request.from, "from")
  const to = request.to === undefined ? Number.MAX_SAFE_INTEGER : safeInteger(request.to, "to")
  const cursor = request.cursor === undefined ? -1 : safeInteger(request.cursor, "cursor")
  const limit = pageSize(request.limit)
  const rows = await db.select({ observedAt: t.observations.observedAt, sourceVersion: t.observations.sourceVersion, kind: t.observations.kind, metadataJson: t.observations.metadataJson, itemCount: t.snapshots.itemCount })
    .from(t.observations)
    .innerJoin(t.snapshots, eq(t.snapshots.id, t.observations.snapshotId))
    .where(and(eq(t.observations.datasetId, request.datasetId), gte(t.observations.observedAt, from), lte(t.observations.observedAt, to), gt(t.observations.observedAt, cursor)))
    .orderBy(asc(t.observations.observedAt))
    .limit(limit + 1)
  const hasMore = rows.length > limit
  const observations = rows.slice(0, limit).map(({ metadataJson, ...row }) => ({ ...row, ...(metadataJson !== null ? { metadata: optionalJson(metadataJson) } : {}) }))
  return { completeness: complete(), dataset, hasMore, observations, ...(hasMore ? { nextCursor: observations.at(-1)!.observedAt } : {}) }
}

export async function getObservation(db: Orm, datasetId: string, observedAt: number) {
  safeInteger(observedAt, "observedAt")
  const dataset = await getDataset(db, datasetId)
  if (!dataset) return { completeness: complete(), dataset: undefined, observation: undefined }
  const row = await db.select().from(t.observations).where(and(eq(t.observations.datasetId, datasetId), eq(t.observations.observedAt, observedAt))).get()
  if (!row) return { completeness: complete(), dataset, observation: undefined }
  const rows = await db.select({ position: t.snapshotItems.position, providerId: t.items.providerId, url: t.items.url, content: t.contents.valueJson, stats: t.metrics.valueJson })
    .from(t.snapshotItems)
    .innerJoin(t.contents, eq(t.contents.id, t.snapshotItems.contentId))
    .innerJoin(t.items, eq(t.items.id, t.contents.itemId))
    .leftJoin(t.metricSnapshotItems, and(eq(t.metricSnapshotItems.snapshotId, row.metricSnapshotId), eq(t.metricSnapshotItems.position, t.snapshotItems.position)))
    .leftJoin(t.metrics, eq(t.metrics.id, t.metricSnapshotItems.metricId))
    .where(eq(t.snapshotItems.snapshotId, row.snapshotId))
    .orderBy(asc(t.snapshotItems.position))
  const items = rows.map((item) => {
    const fields = storedJsonFields(item.content)
    fields.url = JSON.stringify(item.url)
    if (item.stats !== null) fields.stats = fingerprintStoredJson("comparison", item.stats)
    return {
      [storedFields]: fields,
      identity: { providerId: item.providerId, url: item.url },
      position: item.position,
      value: { ...JSON.parse(item.content) as JsonObject, url: item.url, ...(item.stats !== null ? { stats: JSON.parse(item.stats) as Json } : {}) } as JsonObject,
    }
  })
  return { completeness: complete(), dataset, observation: { items, kind: row.kind, observedAt: row.observedAt, sourceVersion: row.sourceVersion, ...(row.metadataJson !== null ? { metadata: optionalJson(row.metadataJson) } : {}) } }
}

async function compareObservations(db: Orm, request: Extract<HistoryRequest, { type: "compare" }>) {
  const beforeResult = await getObservation(db, request.datasetId, request.before)
  const afterResult = await getObservation(db, request.datasetId, request.after)
  const before = beforeResult.observation
  const after = afterResult.observation
  const warnings: string[] = []
  if (!before) warnings.push(`Before observation ${request.before} is unavailable`)
  if (!after) warnings.push(`After observation ${request.after} is unavailable`)
  const base = { completeness: { complete: warnings.length === 0, warnings }, ...(beforeResult.dataset ?? afterResult.dataset ? { dataset: beforeResult.dataset ?? afterResult.dataset } : {}) }
  if (!before || !after) return { ...base, diff: undefined }
  const key = (item: typeof before.items[number]) => JSON.stringify([item.identity.providerId, item.identity.url])
  const old = new Map(before.items.map(item => [key(item), item]))
  const current = new Map(after.items.map(item => [key(item), item]))
  const moved = []
  const updated = []
  for (const item of after.items) {
    const previous = old.get(key(item))
    if (!previous) continue
    if (before.kind === "ranking" && after.kind === "ranking" && previous.position !== item.position) moved.push({ identity: item.identity, beforePosition: previous.position, afterPosition: item.position })
    const fields = [...new Set([...Object.keys(previous.value), ...Object.keys(item.value)])].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
    const changedFields = fields.filter(field => previous[storedFields][field] !== item[storedFields][field])
    if (changedFields.length) updated.push({ identity: item.identity, before: previous, after: item, changedFields })
  }
  return { ...base, diff: { added: after.items.filter(item => !old.has(key(item))), missing: before.items.filter(item => !current.has(key(item))), moved, updated, beforeObservedAt: before.observedAt, afterObservedAt: after.observedAt } }
}

function historyKind(load: RetainedLoad): "list" | "ranking" | "timeline" {
  const metadata = load.result.metadata as JsonObject | undefined
  const sourceMetadata = load.result.source.metadata as JsonObject | undefined
  const type = metadata && typeof metadata === "object" && Object.hasOwn(metadata, "type") ? metadata.type : sourceMetadata?.type
  if (type !== undefined) {
    if (type === "list" || type === "ranking") return type
    throw new Error("Retained Source presentation type must be list or ranking")
  }
  let previous = Number.MAX_SAFE_INTEGER
  for (const item of load.result.items) {
    if (typeof item.publishedAt !== "number" || !Number.isSafeInteger(item.publishedAt) || item.publishedAt < 0 || item.publishedAt > previous) return "list"
    previous = item.publishedAt
  }
  return load.result.items.length ? "timeline" : "list"
}

export async function retainSourceLoad(db: Orm, workerId: string, load: RetainedLoad): Promise<boolean> {
  if (!workerId) throw new Error("workerId is empty")
  const observedAt = safeInteger(load.fetchedAt, "fetchedAt")
  const sourceVersion = safeInteger(load.result.source.version, "sourceVersion")
  const sourceId = load.result.source.id
  const providerId = sourceId.split(":")[0]
  if (!providerId || !sourceId.includes(":")) throw new Error("sourceId has no provider")
  const kind = historyKind(load)
  const paramsJson = canonicalJson(load.params)
  let dataset = await db.select().from(t.datasets).where(and(eq(t.datasets.workerId, workerId), eq(t.datasets.sourceId, sourceId), eq(t.datasets.sourceVersion, sourceVersion), eq(t.datasets.paramsJson, paramsJson))).get()
  if (!dataset) {
    dataset = { id: createId(), workerId, sourceId, sourceVersion, providerId, paramsJson, lastObservedAt: observedAt, observationCount: 0 }
    await db.insert(t.datasets).values(dataset)
  }
  const duplicate = await db.select({ id: t.observations.id }).from(t.observations).where(and(eq(t.observations.datasetId, dataset.id), eq(t.observations.observedAt, observedAt))).get()
  if (duplicate) return false
  const logicalStreamKey = sourceRequestKey(workerId, sourceId, load.params)
  const contentIds: number[] = []
  const metricIds: [number, number][] = []
  for (const [index, value] of load.result.items.entries()) {
    const { url, stats, ...content } = value
    if (typeof url !== "string" || !url) throw new Error("Retained item has no URL")
    const hash = fingerprint("history-content", [providerId, url, content])
    let stored = await db.select({ id: t.contents.id }).from(t.contents).where(eq(t.contents.fingerprint, hash)).get()
    if (!stored) {
      await db.insert(t.items).values({ providerId, url }).onConflictDoNothing()
      const identity = await db.select({ id: t.items.id }).from(t.items).where(and(eq(t.items.providerId, providerId), eq(t.items.url, url))).get()
      stored = await db.insert(t.contents).values({ itemId: identity!.id, fingerprint: hash, valueJson: canonicalJson(content) }).returning({ id: t.contents.id }).get()
    }
    contentIds.push(stored!.id)
    if (Object.hasOwn(value, "stats")) {
      const metricHash = fingerprint("history-metrics", stats!)
      let metric = await db.select({ id: t.metrics.id }).from(t.metrics).where(eq(t.metrics.fingerprint, metricHash)).get()
      metric ??= await db.insert(t.metrics).values({ fingerprint: metricHash, valueJson: canonicalJson(stats!) }).returning({ id: t.metrics.id }).get()
      metricIds.push([index + 1, metric!.id])
    }
    const published = publicationTime(value.publishedAt)
    await db.insert(t.searchItems).values({ logicalStreamKey, url, titleFolded: typeof value.title === "string" ? value.title.toLowerCase() : "", textFolded: foldText(value), publishedAt: published, observedAt, valueJson: canonicalJson(value) }).onConflictDoUpdate({ target: [t.searchItems.logicalStreamKey, t.searchItems.url], set: { titleFolded: sql`excluded.title_folded`, textFolded: sql`excluded.text_folded`, publishedAt: sql`excluded.published_at`, observedAt: sql`excluded.observed_at`, valueJson: sql`excluded.value_json` }, setWhere: sql`excluded.observed_at > ${t.searchItems.observedAt}` })
  }
  const snapshotHash = fingerprint("history-snapshot", contentIds)
  let snapshot = await db.select({ id: t.snapshots.id }).from(t.snapshots).where(eq(t.snapshots.fingerprint, snapshotHash)).get()
  if (!snapshot) {
    snapshot = await db.insert(t.snapshots).values({ fingerprint: snapshotHash, itemCount: contentIds.length }).returning({ id: t.snapshots.id }).get()
    for (const [index, contentId] of contentIds.entries()) await db.insert(t.snapshotItems).values({ snapshotId: snapshot!.id, position: index + 1, contentId })
  }
  const metricsHash = fingerprint("history-metric-snapshot", metricIds)
  let metricSnapshot = await db.select({ id: t.metricSnapshots.id }).from(t.metricSnapshots).where(eq(t.metricSnapshots.fingerprint, metricsHash)).get()
  if (!metricSnapshot) {
    metricSnapshot = await db.insert(t.metricSnapshots).values({ fingerprint: metricsHash }).returning({ id: t.metricSnapshots.id }).get()
    for (const [position, metricId] of metricIds) await db.insert(t.metricSnapshotItems).values({ snapshotId: metricSnapshot!.id, position, metricId })
  }
  await db.insert(t.observations).values({ datasetId: dataset.id, observedAt, sourceVersion, kind, metadataJson: load.result.metadata == null ? null : canonicalJson(load.result.metadata), snapshotId: snapshot!.id, metricSnapshotId: metricSnapshot!.id })
  await db.update(t.datasets).set({ lastObservedAt: sql`max(${t.datasets.lastObservedAt}, ${observedAt})`, observationCount: sql`${t.datasets.observationCount} + 1` }).where(eq(t.datasets.id, dataset.id))
  return true
}

function foldText(value: Json): string {
  if (typeof value === "string") return value.toLowerCase()
  if (value === null || typeof value !== "object") return ""
  return (Array.isArray(value) ? value : Object.keys(value).sort().map(key => value[key]!)).map(foldText).filter(Boolean).join("\n")
}
function publicationTime(value: Json | undefined): number | null {
  if (typeof value === "string" && /^\d+$/.test(value)) return publicationTime(Number(value))
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 0 && Number.isSafeInteger(value < 10_000_000_000 ? value * 1000 : value) ? (value < 10_000_000_000 ? value * 1000 : value) : null
  if (typeof value === "string" && /^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(value)) {
    const time = Date.parse(value)
    return Number.isFinite(time) ? time : null
  }
  return null
}
