import type { RPCInput } from "@newsnext/internal-contracts/rpc"
import { LRUCache } from "@newsnext/shared/memory-cache"

export type ItemReadIdentity = RPCInput<"app.markItemRead">
export type ReadItemsBatch = RPCInput<"app.readItems">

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
  identity: ItemReadIdentity
  read: boolean
  revision: number
  listeners: Set<(read: boolean) => void>
}

/** Independent, mounted-item subscriptions; never reads or invalidates Feed data. */
export class ItemReadState {
  private entries = new Map<string, Entry>()
  private knownRead = new LRUCache<string, boolean>({ max: 10000 })
  private queued = new Set<string>()
  private marks = new Map<string, Promise<void>>()
  private running = false
  private controller?: AbortController
  private transport: ReadItemsTransport

  constructor(transport: ReadItemsTransport) {
    this.transport = transport
  }

  observe(identity: ItemReadIdentity, listener: (read: boolean) => void): () => void {
    const key = identityKey(identity)
    let entry = this.entries.get(key)
    if (!entry) {
      const cached = this.knownRead.get(key)
      entry = { identity, revision: 0, read: cached ?? false, listeners: new Set() }
      this.entries.set(key, entry)
      if (cached === undefined) {
        this.queued.add(key)
        this.schedule()
      }
    }
    entry.listeners.add(listener)
    listener(entry.read)
    return () => {
      entry.listeners.delete(listener)
      if (!entry.listeners.size) {
        this.entries.delete(key)
        this.queued.delete(key)
        if (!this.entries.size)
          this.controller?.abort()
      }
    }
  }

  receive({ feedId, itemIds }: ReadItemsBatch): void {
    // A committed read event supersedes any lookup already in flight.
    for (const itemId of itemIds) {
      const key = identityKey({ feedId, itemId })
      this.knownRead.set(key, true)
      this.queued.delete(key)
      const entry = this.entries.get(key)
      if (entry) entry.revision++
      if (entry && !entry.read) {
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
    this.controller?.abort()
    this.knownRead.clear()
    for (const key of this.entries.keys()) this.queued.add(key)
    this.schedule()
  }

  private schedule(): void {
    if (this.running || !this.queued.size)
      return
    this.running = true
    queueMicrotask(() => void this.drain())
  }

  private async drain(): Promise<void> {
    try {
      while (this.queued.size) {
        const firstKey = this.queued.values().next().value!
        const feedId = this.entries.get(firstKey)!.identity.feedId
        const itemIds: string[] = []
        for (const key of this.queued) {
          const identity = this.entries.get(key)!.identity
          if (identity.feedId !== feedId) continue
          itemIds.push(identity.itemId)
          this.queued.delete(key)
          if (itemIds.length === 200) break
        }
        const captured = itemIds.map((itemId) => {
          const key = identityKey({ feedId, itemId })
          const entry = this.entries.get(key)!
          return { key, itemId, entry, revision: entry.revision }
        })
        const controller = this.controller = new AbortController()
        try {
          const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])
          const result = await this.transport.read(feedId, itemIds, signal)
          if (!signal.aborted) {
            const read = new Set(result)
            for (const capturedEntry of captured) {
              const { key, itemId, entry, revision } = capturedEntry
              if (this.entries.get(key) !== entry || entry.revision !== revision) continue
              const next = read.has(itemId)
              this.knownRead.set(key, next)
              if (entry.read !== next) {
                entry.read = next
                for (const listener of entry.listeners) listener(next)
              }
            }
          }
        } catch (error) {
          if (!controller.signal.aborted)
            this.transport.reportError(error)
        }
      }
    } finally {
      this.controller = undefined
      this.running = false
    }
  }
}
