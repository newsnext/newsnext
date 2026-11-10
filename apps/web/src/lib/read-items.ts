import { LRUCache } from "@newsnext/shared/memory-cache"

interface ReadItemsTransport {
  read: (urls: string[], signal: AbortSignal) => Promise<string[]>
  mark: (url: string) => Promise<void>
  reportError: (error: unknown) => void
}

interface Entry {
  read: boolean
  listeners: Set<(read: boolean) => void>
}

/** Independent, mounted-item subscriptions; never reads or invalidates Feed data. */
export class ItemReadState {
  private entries = new Map<string, Entry>()
  private knownRead = new LRUCache<string, true>({ max: 10000 })
  private queued = new Set<string>()
  private marks = new Map<string, Promise<void>>()
  private running = false
  private controller?: AbortController
  private transport: ReadItemsTransport

  constructor(transport: ReadItemsTransport) {
    this.transport = transport
  }

  observe(url: string, listener: (read: boolean) => void): () => void {
    let entry = this.entries.get(url)
    if (!entry) {
      entry = { read: this.knownRead.get(url) ?? false, listeners: new Set() }
      this.entries.set(url, entry)
      if (!entry.read) {
        this.queued.add(url)
        this.schedule()
      }
    }
    entry.listeners.add(listener)
    listener(entry.read)
    return () => {
      entry.listeners.delete(listener)
      if (!entry.listeners.size) {
        this.entries.delete(url)
        this.queued.delete(url)
        if (!this.entries.size)
          this.controller?.abort()
      }
    }
  }

  receive(urls: string[]): void {
    // Read status is monotonic; a late unread query cannot overwrite a read event.
    for (const url of urls) {
      this.knownRead.set(url, true)
      this.queued.delete(url)
      const entry = this.entries.get(url)
      if (entry && !entry.read) {
        entry.read = true
        for (const listener of entry.listeners)
          listener(true)
      }
    }
  }

  mark(url: string): Promise<void> {
    if (this.entries.get(url)?.read || this.knownRead.get(url))
      return Promise.resolve()
    const pending = this.marks.get(url)
    if (pending)
      return pending
    const request = this.transport.mark(url).then(() => this.receive([url])).finally(() => this.marks.delete(url))
    this.marks.set(url, request)
    return request
  }

  refresh(): void {
    for (const [url, entry] of this.entries) {
      if (!entry.read)
        this.queued.add(url)
    }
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
        const urls: string[] = []
        for (const url of this.queued) {
          urls.push(url)
          this.queued.delete(url)
          if (urls.length === 200)
            break
        }
        const controller = this.controller = new AbortController()
        try {
          const result = await this.transport.read(urls, AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]))
          if (!controller.signal.aborted)
            this.receive(result)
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
