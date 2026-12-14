import type { RPCInput } from "@newsnext/internal-contracts/rpc"
import { MAX_READ_ITEM_BATCH } from "@newsnext/internal-contracts/web-limits"
import { LRUCache } from "@newsnext/shared/memory-cache"

export type ItemReadIdentity = RPCInput<"app.markItemRead">

export function itemReadIdentity(feedId: string | undefined, item: { id?: string, url: string }): ItemReadIdentity | undefined {
  const itemId = item.id || item.url
  return feedId && itemId ? { feedId, itemId } : undefined
}

const identityKey = (identity: ItemReadIdentity) => JSON.stringify([identity.feedId, identity.itemId])

interface ReadItemsTransport {
  read: (feedId: string, itemIds: string[], signal: AbortSignal) => Promise<string[]>
  mark: (identity: ItemReadIdentity) => Promise<void>
  reportError: (error: unknown) => void
}

interface Entry {
  key: string
  identity: ItemReadIdentity
  read: boolean
  listeners: Set<(read: boolean) => void>
}

/** Independent, mounted-item subscriptions; never reads or invalidates Feed data. */
export class ItemReadState {
  private entries = new Map<string, Entry>()
  private knownRead = new LRUCache<string, boolean>({ max: 10000 })
  private queued = new Map<string, Set<Entry>>()
  private active = new Map<string, { rows: Set<Entry>, controller: AbortController }>()
  private marks = new Map<string, Promise<void>>()
  private scheduled = false
  private transport: ReadItemsTransport

  constructor(transport: ReadItemsTransport) {
    this.transport = transport
  }

  observe(identity: ItemReadIdentity, listener: (read: boolean) => void): () => void {
    const key = identityKey(identity)
    let entry = this.entries.get(key)
    if (!entry) {
      const cached = this.knownRead.get(key)
      entry = { key, identity, read: cached ?? false, listeners: new Set() }
      this.entries.set(key, entry)
      if (cached === undefined)
        this.enqueue(entry)
    }
    entry.listeners.add(listener)
    listener(entry.read)
    return () => {
      if (entry.listeners.delete(listener) && !entry.listeners.size) {
        this.entries.delete(key)
        this.removeLookup(entry)
      }
    }
  }

  receive({ feedId, itemIds }: RPCInput<"app.readItems">): void {
    // A committed read event supersedes any lookup already in flight.
    for (const itemId of itemIds) {
      const key = identityKey({ feedId, itemId })
      this.knownRead.set(key, true)
      const entry = this.entries.get(key)
      if (!entry) continue
      this.removeLookup(entry)
      if (!entry.read) {
        entry.read = true
        for (const listener of entry.listeners)
          listener(true)
      }
    }
  }

  mark(identity: ItemReadIdentity): Promise<void> {
    const key = identityKey(identity)
    if (this.entries.get(key)?.read || this.knownRead.get(key))
      return Promise.resolve()
    const pending = this.marks.get(key)
    if (pending)
      return pending
    const request = this.transport.mark(identity).then(() => this.receive({ feedId: identity.feedId, itemIds: [identity.itemId] })).finally(() => this.marks.delete(key))
    this.marks.set(key, request)
    return request
  }

  refresh(): void {
    for (const { controller } of this.active.values()) controller.abort()
    this.knownRead.clear()
    for (const entry of this.entries.values()) this.enqueue(entry)
  }

  private enqueue(entry: Entry): void {
    const { feedId } = entry.identity
    let pending = this.queued.get(feedId)
    if (!pending) this.queued.set(feedId, pending = new Set())
    pending.add(entry)
    this.schedule()
  }

  private removeLookup(entry: Entry): void {
    const { feedId } = entry.identity
    const pending = this.queued.get(feedId)
    if (pending?.delete(entry) && !pending.size)
      this.queued.delete(feedId)
    const batch = this.active.get(feedId)
    if (batch?.rows.delete(entry) && !batch.rows.size)
      batch.controller.abort()
  }

  private schedule(): void {
    if (this.scheduled || !this.queued.size)
      return
    this.scheduled = true
    queueMicrotask(() => {
      this.scheduled = false
      for (const [feedId, pending] of this.queued) {
        if (!this.active.has(feedId))
          void this.lookup(feedId, pending)
      }
    })
  }

  private async lookup(feedId: string, pending: Set<Entry>): Promise<void> {
    const rows = new Set<Entry>()
    for (const row of pending) {
      pending.delete(row)
      rows.add(row)
      if (rows.size === MAX_READ_ITEM_BATCH) break
    }
    if (!pending.size) this.queued.delete(feedId)

    const controller = new AbortController()
    this.active.set(feedId, { rows, controller })
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])
    // Release the Feed immediately on cancellation, even if transport never settles.
    const release = () => {
      this.active.delete(feedId)
      this.schedule()
    }
    signal.addEventListener("abort", release, { once: true })
    try {
      const itemIds = Array.from(rows, row => row.identity.itemId)
      const read = new Set(await this.transport.read(feedId, itemIds, signal))
      for (const row of rows) {
        if (signal.aborted) return
        const next = read.has(row.identity.itemId)
        this.knownRead.set(row.key, next)
        if (row.read !== next) {
          row.read = next
          for (const listener of row.listeners) listener(next)
        }
      }
    } catch (error) {
      if (!controller.signal.aborted)
        this.transport.reportError(error)
    } finally {
      signal.removeEventListener("abort", release)
      if (!signal.aborted) release()
    }
  }
}
