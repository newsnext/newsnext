import type { WorkspaceLiveCard } from "@newsnext/internal-contracts/native-protocol"
import type { Json } from "../identity.ts"
import type { Orm } from "./connection.ts"
import type { HistoryRequest, HistoryResult, RetainedLoad } from "./history.ts"
import type { Search } from "./search.ts"
import { Buffer } from "node:buffer"
import { existsSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import { and, asc, eq, gte, inArray, isNotNull, lte, min, notLike, sql } from "drizzle-orm"
import { canonicalJson, safeInteger } from "../identity.ts"
import { acquireWriter, connect, initializeHistory, SCHEMA_VERSION, writeTransaction } from "./connection.ts"
import { queryHistory, retainSourceLoad } from "./history.ts"
import { SearchReaders } from "./readers.ts"
import { cacheEntries, collectionBindings, collectionPolicies, contents, datasets, items, observations, schemaMetadata, searchItems, snapshotItems } from "./tables.ts"

export function cachePath(historyPath: string): string {
  return join(dirname(historyPath), basename(historyPath) === "newsnext.history.db" ? "newsnext.cache.db" : `${basename(historyPath).replace(/\.[^.]*$/, "")}.cache.db`)
}
export class Database {
  readonly history: Awaited<ReturnType<typeof connect>>
  readonly cache: Awaited<ReturnType<typeof connect>> | undefined
  readonly path: string
  readonly readonly: boolean
  private readonly historyRead: Awaited<ReturnType<typeof connect>>
  private readonly cacheRead: Awaited<ReturnType<typeof connect>> | undefined
  private readonly writer: Awaited<ReturnType<typeof acquireWriter>> | undefined
  private readonly readers: SearchReaders
  private constructor(
    history: Awaited<ReturnType<typeof connect>>,
    cache: Awaited<ReturnType<typeof connect>> | undefined,
    path: string,
    readonly: boolean,
    historyRead: Awaited<ReturnType<typeof connect>>,
    cacheRead: Awaited<ReturnType<typeof connect>> | undefined,
    writer: Awaited<ReturnType<typeof acquireWriter>> | undefined,
  ) {
    this.writer = writer
    this.history = history
    this.cache = cache
    this.path = path
    this.readonly = readonly
    this.historyRead = historyRead
    this.cacheRead = cacheRead
    this.readers = new SearchReaders(path)
  }

  static async open(path: string, options: { readonly?: boolean, create?: boolean } = {}) {
    if (!existsSync(path) && !options.create) throw new Error("Database does not exist; use --create to initialize a database")
    const writer = options.readonly ? undefined : await acquireWriter(path)
    let history: Awaited<ReturnType<typeof connect>>
    try {
      // Validate history before enabling WAL or changing its persistent state.
      if (existsSync(path)) {
        const existing = await connect(path, true)
        try {
          initializeHistory(existing.client, false)
        } finally {
          existing.client.close()
        }
      }
      history = await connect(path, options.readonly)
    } catch (error) {
      writer?.close()
      throw error
    }
    let cache: Awaited<ReturnType<typeof connect>> | undefined
    let historyRead: Awaited<ReturnType<typeof connect>> | undefined, cacheRead: Awaited<ReturnType<typeof connect>> | undefined
    try {
      initializeHistory(history.client, options.create ?? false)
      const pathCache = cachePath(path)
      if (existsSync(pathCache) || !options.readonly) {
        cache = await connect(pathCache, options.readonly)
        if (!options.readonly) cache.client.exec("CREATE TABLE IF NOT EXISTS cache_entries (namespace TEXT NOT NULL, key TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER, value_json TEXT NOT NULL, PRIMARY KEY(namespace,key)); CREATE INDEX IF NOT EXISTS cache_expiration ON cache_entries(expires_at);")
      }
      historyRead = options.readonly ? history : await connect(path, true)
      cacheRead = !cache || options.readonly ? cache : await connect(pathCache, true)
      return new Database(history, cache, path, options.readonly ?? false, historyRead, cacheRead, writer)
    } catch (error) {
      if (historyRead && historyRead !== history) historyRead.client.close()
      if (cacheRead && cacheRead !== cache) cacheRead.client.close()
      history.client.close()
      if (cache) cache.client.close()
      writer?.close()
      throw error
    }
  }

  async close() {
    await this.readers.close()
    if (this.historyRead !== this.history) this.historyRead.client.close()
    if (this.cacheRead && this.cacheRead !== this.cache) this.cacheRead.client.close()
    this.history.client.close()
    if (this.cache) this.cache.client.close()
    this.writer?.close()
  }

  query<R extends HistoryRequest>(request: R): Promise<HistoryResult<R>> {
    return queryHistory(this.historyRead.db, request) as Promise<HistoryResult<R>>
  }

  async retain(workerId: string, load: RetainedLoad) {
    if (this.readonly) throw new Error("Database is read-only")
    return writeTransaction(this.history.client, db => retainSourceLoad(db, workerId, load))
  }

  transaction<T>(fn: (db: Orm) => T extends PromiseLike<unknown> ? never : T) {
    if (this.readonly) throw new Error("Database is read-only")
    return writeTransaction(this.history.client, fn)
  }

  search(cards: WorkspaceLiveCard[], query: Search) {
    return this.readers.search(cards, query)
  }

  async rankingPositions(card: WorkspaceLiveCard, version: number, params: Json, url: string, since: number) {
    const db = this.historyRead.db
    // Resolve each snapshot entry by primary key; a correlated content-ID subquery
    // rescans history_contents for every position and blocks the daemon event loop.
    return db.select({
      observedAt: observations.observedAt,
      position: min(sql<number>`CASE WHEN ${items.id} IS NOT NULL THEN ${snapshotItems.position} END`).mapWith(Number),
    }).from(datasets).innerJoin(observations, eq(observations.datasetId, datasets.id)).leftJoin(snapshotItems, eq(snapshotItems.snapshotId, observations.snapshotId)).leftJoin(contents, eq(contents.id, snapshotItems.contentId)).leftJoin(items, and(eq(items.id, contents.itemId), eq(items.providerId, datasets.providerId), eq(items.url, url))).where(and(eq(datasets.workerId, card.historyWorkerId ?? card.workerId), eq(datasets.sourceId, card.sourceId), eq(datasets.sourceVersion, version), eq(datasets.paramsJson, canonicalJson(params)), eq(observations.kind, "ranking"), gte(observations.observedAt, since))).groupBy(observations.id).orderBy(asc(observations.observedAt))
  }

  async collectionState() {
    return { policies: new Map((await this.historyRead.db.select().from(collectionPolicies)).map(row => [row.streamKey, JSON.parse(row.stateJson) as unknown])), bindings: new Map((await this.historyRead.db.select().from(collectionBindings)).map(row => [row.requestKey, row.streamKey])) }
  }

  datasetCounts() {
    return this.historyRead.db.select({ workerId: datasets.workerId, sourceId: datasets.sourceId, sourceVersion: datasets.sourceVersion, paramsJson: datasets.paramsJson, observationCount: datasets.observationCount }).from(datasets)
  }

  async saveCollection(policies: Map<string, Json>, bindings: Map<string, string>) {
    this.transaction((db) => {
      for (const [streamKey, state] of policies) db.insert(collectionPolicies).values({ streamKey, stateJson: canonicalJson(state) }).onConflictDoUpdate({ target: collectionPolicies.streamKey, set: { stateJson: canonicalJson(state) } }).run()
      for (const [requestKey, streamKey] of bindings) db.insert(collectionBindings).values({ requestKey, streamKey }).onConflictDoUpdate({ target: collectionBindings.requestKey, set: { streamKey } }).run()
    })
  }

  async getCache(namespace: string, keys: string[], includeExpired = false) {
    validateCache(namespace, keys)
    if (!this.cacheRead || !keys.length) return { entries: {} }
    const rows = await this.cacheRead.db.select().from(cacheEntries).where(and(eq(cacheEntries.namespace, namespace), inArray(cacheEntries.key, keys)))
    const entries: Record<string, { value: Json, createdAt: number, expiresAt: number | null }> = Object.create(null)
    for (const row of rows) {
      if (includeExpired || row.expiresAt === null || row.expiresAt > Date.now()) entries[row.key] = { value: JSON.parse(row.valueJson) as Json, createdAt: row.createdAt, expiresAt: row.expiresAt }
    }
    return { entries }
  }

  async putCache(namespace: string, entries: { key: string, value: Json }[], ttlMs?: number, createdAt = Date.now()) {
    if (this.readonly || !this.cache) throw new Error("Cache database is read-only or unavailable")
    validateCache(namespace, entries.map(entry => entry.key))
    safeInteger(createdAt, "createdAt")
    if (ttlMs !== undefined && (safeInteger(ttlMs, "ttlMs", 1) > 315_360_000_000)) throw new Error("ttlMs must be 1–315360000000")
    const expiresAt = ttlMs === undefined ? null : safeInteger(createdAt + ttlMs, "expiresAt")
    const rows = entries.map(entry => ({ namespace, key: entry.key, valueJson: canonicalJson(entry.value), createdAt, expiresAt }))
    writeTransaction(this.cache.client, (db) => {
      db.delete(cacheEntries).where(and(isNotNull(cacheEntries.expiresAt), lte(cacheEntries.expiresAt, Date.now()), notLike(cacheEntries.namespace, "insight-snapshot:%"))).run()
      for (const row of rows) {
        db.insert(cacheEntries).values(row).onConflictDoUpdate({ target: [cacheEntries.namespace, cacheEntries.key], set: { valueJson: row.valueJson, createdAt, expiresAt } }).run()
      }
    })
    return { stored: entries.length }
  }

  async inspect() {
    const schema = this.historyRead.client.query("SELECT name, type, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all()
    const db = this.historyRead.db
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
