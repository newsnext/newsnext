import type { LiveCardSnapshotMetadata } from "@newsnext/application/feed/live-cards"
import type { WorkspaceLiveCard } from "@newsnext/internal-contracts/native-protocol"
import type { Json } from "../identity.ts"
import type { HistoryRequest, HistoryResult, RetainedLoad } from "./history.ts"
import type { Search } from "./search.ts"
import { Buffer } from "node:buffer"
import { existsSync } from "node:fs"
import { and, asc, eq, gt, gte, inArray, isNotNull, isNull, lte, min, notLike, or, sql } from "drizzle-orm"
import { canonicalJson, safeInteger, serializeJson } from "../identity.ts"
import { acquireWriter, connect, initializeHistory, SCHEMA_VERSION, writeTransaction } from "./connection.ts"
import { queryHistory, retainFeedLoad } from "./history.ts"
import { cachePath } from "./paths.ts"
import { searchHistory } from "./search.ts"
import { cacheEntries, collectionBindings, collectionPolicies, contents, datasets, items, observations, schemaMetadata, searchItems, snapshotItems } from "./tables.ts"

export class DatabaseStore {
  private readonly history: Awaited<ReturnType<typeof connect>>
  private readonly cache: Awaited<ReturnType<typeof connect>> | undefined
  private readonly readonly: boolean
  private readonly writer: Awaited<ReturnType<typeof acquireWriter>> | undefined
  private constructor(
    history: Awaited<ReturnType<typeof connect>>,
    cache: Awaited<ReturnType<typeof connect>> | undefined,
    readonly: boolean,
    writer: Awaited<ReturnType<typeof acquireWriter>> | undefined,
  ) {
    this.writer = writer
    this.history = history
    this.cache = cache
    this.readonly = readonly
  }

  static async open(path: string, options: { readonly?: boolean, create?: boolean } = {}) {
    if (!existsSync(path) && !options.create) throw new Error("Database does not exist; use --create to initialize a database")
    const writer = options.readonly ? undefined : await acquireWriter(path)
    let history: Awaited<ReturnType<typeof connect>> | undefined
    let cache: Awaited<ReturnType<typeof connect>> | undefined
    try {
      const existing = existsSync(path)
      history = await connect(path, existing || options.readonly)
      initializeHistory(history.client, !existing && (options.create ?? false))
      // Validate existing history before opening a WAL writer; readers reuse this connection.
      if (existing && !options.readonly) {
        history.client.close()
        history = undefined
        history = await connect(path)
      }
      const pathCache = cachePath(path)
      if (existsSync(pathCache) || !options.readonly) {
        cache = await connect(pathCache, options.readonly)
        if (!options.readonly) cache.client.exec("CREATE TABLE IF NOT EXISTS cache_entries (namespace TEXT NOT NULL, key TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER, value_json TEXT NOT NULL, PRIMARY KEY(namespace,key)); CREATE INDEX IF NOT EXISTS cache_expiration ON cache_entries(expires_at);")
      }
      return new DatabaseStore(history, cache, options.readonly ?? false, writer)
    } catch (error) {
      history?.client.close()
      cache?.client.close()
      writer?.close()
      throw error
    }
  }

  close() {
    this.history.client.close()
    this.cache?.client.close()
    this.writer?.close()
  }

  query<R extends HistoryRequest>(request: R): HistoryResult<R> {
    return queryHistory(this.history.db, request) as HistoryResult<R>
  }

  retain(historyScopeId: string, load: RetainedLoad) {
    if (this.readonly) throw new Error("Database is read-only")
    return writeTransaction(this.history.client, db => retainFeedLoad(db, historyScopeId, load))
  }

  search(cards: WorkspaceLiveCard[], query: Search) {
    return searchHistory(this.history.db, cards, query)
  }

  rankingPositions(card: WorkspaceLiveCard, version: number, params: Json, url: string, since: number) {
    const db = this.history.db
    // Resolve each snapshot entry by primary key instead of rescanning content
    // history in a correlated subquery for every position.
    return db.select({
      observedAt: observations.observedAt,
      position: min(sql<number>`CASE WHEN ${items.id} IS NOT NULL THEN ${snapshotItems.position} END`).mapWith(Number),
    }).from(datasets).innerJoin(observations, eq(observations.datasetId, datasets.id)).leftJoin(snapshotItems, eq(snapshotItems.snapshotId, observations.snapshotId)).leftJoin(contents, eq(contents.id, snapshotItems.contentId)).leftJoin(items, and(eq(items.id, contents.itemId), eq(items.sourceId, datasets.sourceId), eq(items.url, url))).where(and(eq(datasets.historyScopeId, card.historyScopeId), eq(datasets.feedId, card.feedId), eq(datasets.feedVersion, version), eq(datasets.paramsJson, canonicalJson(params)), eq(observations.kind, "ranking"), gte(observations.observedAt, since))).groupBy(observations.id).orderBy(asc(observations.observedAt)).all()
  }

  collectionState() {
    return { policies: new Map(this.history.db.select().from(collectionPolicies).all().map(row => [row.streamKey, JSON.parse(row.stateJson) as unknown])), bindings: new Map(this.history.db.select().from(collectionBindings).all().map(row => [row.requestKey, row.streamKey])) }
  }

  datasetCounts() {
    return this.history.db.select({ historyScopeId: datasets.historyScopeId, feedId: datasets.feedId, feedVersion: datasets.feedVersion, paramsJson: datasets.paramsJson, observationCount: datasets.observationCount }).from(datasets).all()
  }

  saveCollection(policies: Map<string, Json>, bindings: Map<string, string>) {
    writeTransaction(this.history.client, (db) => {
      for (const [streamKey, state] of policies) db.insert(collectionPolicies).values({ streamKey, stateJson: canonicalJson(state) }).onConflictDoUpdate({ target: collectionPolicies.streamKey, set: { stateJson: canonicalJson(state) } }).run()
      for (const [requestKey, streamKey] of bindings) db.insert(collectionBindings).values({ requestKey, streamKey }).onConflictDoUpdate({ target: collectionBindings.requestKey, set: { streamKey } }).run()
    })
  }

  getCache(namespace: string, keys: string[], includeExpired = false) {
    validateCache(namespace, keys)
    if (!this.cache || !keys.length) return { entries: {} }
    const rows = this.cache.db.select().from(cacheEntries).where(and(eq(cacheEntries.namespace, namespace), inArray(cacheEntries.key, keys))).all()
    const entries: Record<string, { value: Json, createdAt: number, expiresAt: number | null }> = Object.create(null)
    for (const row of rows) {
      if (includeExpired || row.expiresAt === null || row.expiresAt > Date.now()) entries[row.key] = { value: JSON.parse(row.valueJson) as Json, createdAt: row.createdAt, expiresAt: row.expiresAt }
    }
    return { entries }
  }

  cardSnapshotMetadata(keys: string[]): { cardId: string, snapshot: LiveCardSnapshotMetadata }[] {
    validateCache("app-card", keys)
    if (!this.cache || !keys.length) return []
    const rows = this.cache.db.select({
      cardId: cacheEntries.key,
      // One JSON extraction parses the stored document once and never transfers items.
      value: sql<string>`json_extract(${cacheEntries.valueJson}, '$.params', '$.result.feed', '$.result.metadata', '$.loadedAt')`,
    }).from(cacheEntries).where(and(eq(cacheEntries.namespace, "app-card"), inArray(cacheEntries.key, keys), or(isNull(cacheEntries.expiresAt), gt(cacheEntries.expiresAt, Date.now())))).all()
    return rows.map((row) => {
      const [params, feed, metadata, loadedAt] = JSON.parse(row.value) as [LiveCardSnapshotMetadata["params"], LiveCardSnapshotMetadata["result"]["feed"], LiveCardSnapshotMetadata["result"]["metadata"] | null, number]
      return { cardId: row.cardId, snapshot: { params, loadedAt, result: { feed, ...(metadata == null ? {} : { metadata }) } } }
    })
  }

  putCache(namespace: string, entries: { key: string, value: Json }[], ttlMs?: number, createdAt = Date.now()) {
    if (this.readonly || !this.cache) throw new Error("Cache database is read-only or unavailable")
    validateCache(namespace, entries.map(entry => entry.key))
    safeInteger(createdAt, "createdAt")
    if (ttlMs !== undefined && (safeInteger(ttlMs, "ttlMs", 1) > 315_360_000_000)) throw new Error("ttlMs must be 1–315360000000")
    const expiresAt = ttlMs === undefined ? null : safeInteger(createdAt + ttlMs, "expiresAt")
    const rows = entries.map(entry => ({ namespace, key: entry.key, valueJson: serializeJson(entry.value), createdAt, expiresAt }))
    writeTransaction(this.cache.client, (db) => {
      db.delete(cacheEntries).where(and(isNotNull(cacheEntries.expiresAt), lte(cacheEntries.expiresAt, Date.now()), notLike(cacheEntries.namespace, "insight-snapshot:%"))).run()
      for (const row of rows) {
        db.insert(cacheEntries).values(row).onConflictDoUpdate({ target: [cacheEntries.namespace, cacheEntries.key], set: { valueJson: row.valueJson, createdAt, expiresAt } }).run()
      }
    })
    return { stored: entries.length }
  }

  inspect() {
    const schema = this.history.client.query("SELECT name, type, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all()
    const db = this.history.db
    const counts = db.select({ datasets: db.$count(datasets), observations: db.$count(observations), searchItems: db.$count(searchItems) })
      .from(schemaMetadata)
      .where(eq(schemaMetadata.id, 1))
      .get()
    return { schemaVersion: SCHEMA_VERSION, counts, schema, cacheAvailable: !!this.cache }
  }
}
function validateCache(namespace: string, keys: string[]) {
  if (!namespace || Buffer.byteLength(namespace) > 128 || keys.length > 100 || keys.some(key => !key || Buffer.byteLength(key) > 512)) throw new Error("Invalid cache namespace or keys")
}
