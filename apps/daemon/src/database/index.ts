import type { WorkspaceLiveCard } from "@newsnext/internal-contracts/native-protocol"
import type { Json } from "../identity.ts"
import type { HistoryRequest, HistoryResult, RetainedLoad } from "./history.ts"
import type { Search } from "./search.ts"
import { DatabaseWorkers } from "./workers.ts"

export class Database {
  readonly path: string
  readonly readonly: boolean
  private readonly readers: DatabaseWorkers
  private readonly writer?: DatabaseWorkers
  private closing?: Promise<void>

  private constructor(path: string, readonly: boolean, create: boolean) {
    this.path = path
    this.readonly = readonly
    this.readers = new DatabaseWorkers(path, { readonly: true })
    if (!readonly) this.writer = new DatabaseWorkers(path, { readonly: false, create })
  }

  static async open(path: string, options: { readonly?: boolean, create?: boolean } = {}) {
    const database = new Database(path, options.readonly ?? false, options.create ?? false)
    try {
      await (database.writer ?? database.readers).open()
      return database
    } catch (error) {
      await database.close()
      throw error
    }
  }

  close() {
    this.closing ??= Promise.all([this.writer?.close(), this.readers.close()]).then(() => {})
    return this.closing
  }

  query<R extends HistoryRequest>(request: R): Promise<HistoryResult<R>> {
    return this.readers.request("query", request) as Promise<HistoryResult<R>>
  }

  async retain(historyScopeId: string, load: RetainedLoad) {
    if (!this.writer) throw new Error("Database is read-only")
    return this.writer.request("retain", historyScopeId, load)
  }

  search(cards: WorkspaceLiveCard[], query: Search) {
    return this.readers.request("search", cards, query)
  }

  rankingPositions(card: WorkspaceLiveCard, version: number, params: Json, url: string, since: number) {
    return this.readers.request("rankingPositions", card, version, params, url, since)
  }

  collectionState() {
    return this.readers.request("collectionState")
  }

  datasetCounts() {
    return this.readers.request("datasetCounts")
  }

  async saveCollection(policies: Map<string, Json>, bindings: Map<string, string>) {
    if (!this.writer) throw new Error("Database is read-only")
    return this.writer.request("saveCollection", policies, bindings)
  }

  async getCache(namespace: string, keys: string[], includeExpired = false) {
    const result = await this.readers.request("getCache", namespace, keys, includeExpired)
    // Structured cloning normalizes object prototypes; preserve safe cache-key lookup.
    Object.setPrototypeOf(result.entries, null)
    return result
  }

  cardSnapshotMetadata(cardIds: string[]) {
    return this.readers.request("cardSnapshotMetadata", cardIds)
  }

  async putCache(namespace: string, entries: { key: string, value: Json }[], ttlMs?: number, createdAt = Date.now()) {
    if (!this.writer) throw new Error("Cache database is read-only or unavailable")
    return this.writer.request("putCache", namespace, entries, ttlMs, createdAt)
  }

  inspect() {
    return this.readers.request("inspect")
  }
}
