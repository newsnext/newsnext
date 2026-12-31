import type { AllActionContract } from "../actions/index.js"
import type { HelpQuery, MethodHelp, CacheComputeQuery, CacheEntry, CacheGetQuery, CachePutQuery, CallOptions, CompareQuery, Comparison, Dataset, DatasetPage, DatasetQuery, ExportQuery, HistoryLatestQuery, HistorySearchPage, HistorySearchQuery, JsonObject, JsonValue, Observation, ObservationGetQuery, ObservationPage, ObservationQuery, ObservationResult, Status } from "./types.js"
import { createActionsClient } from "../actions/client.js"
import { historyTime, NewsNextError, singleResponse, timeRange } from "./protocol.js"

export type SdkTransport = (request: object, options: CallOptions) => AsyncGenerator<unknown>

type ModuleName = Exclude<keyof NewsNextClient, "status" | "help" | "plugins">
type PluginNamespaces = Record<string, Record<string, (input?: JsonObject, options?: CallOptions) => Promise<JsonValue>>>

export class NewsNextClient {
  private readonly options: CallOptions
  private readonly transport: SdkTransport

  constructor(options: CallOptions, transport: SdkTransport) {
    this.options = { ...options }
    this.transport = transport
  }

  private async* stream<T>(request: object, options?: CallOptions): AsyncGenerator<T> {
    yield* this.transport(request, {
      timeoutMs: options?.timeoutMs ?? this.options.timeoutMs,
      signal: options?.signal ?? this.options.signal,
    }) as AsyncGenerator<T>
  }

  private call<T>(request: object, options?: CallOptions): Promise<T> {
    return singleResponse<T>(this.stream(request, options))
  }

  private invoke<T>(method: string, input: unknown, options?: CallOptions): Promise<T> {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      return Promise.reject(new NewsNextError("INVALID_PARAMS", `Expected an object. See client.help({ path: "${method}" })`))
    }
    return this.call({ ...input, method }, options)
  }

  status(input: Record<string, never> = {}, options?: CallOptions): Promise<Status> {
    return this.invoke("status", input, options)
  }

  /** Discover available modules, list a module's methods or inspect one call. */
  help(query?: HelpQuery & { path?: "" | "plugins" }, options?: CallOptions): Promise<string[]>
  help(query: HelpQuery & { path: "status" | "help" | `${ModuleName}.${string}` | `plugins.${string}.${string}` }, options?: CallOptions): Promise<MethodHelp | null>
  help(query: HelpQuery & { path: ModuleName | `plugins.${string}` }, options?: CallOptions): Promise<MethodHelp[] | null>
  help(query?: HelpQuery, options?: CallOptions): Promise<string[] | MethodHelp[] | MethodHelp | null>
  help(query: HelpQuery = {}, options?: CallOptions): Promise<string[] | MethodHelp[] | MethodHelp | null> {
    return this.invoke("help", query, options)
  }

  private readonly methods = createActionsClient<readonly AllActionContract[], CallOptions>(this.invoke.bind(this))
  readonly board = this.methods.board
  readonly source = this.methods.source
  readonly feed = this.methods.feed
  readonly liveCard = this.methods.liveCard
  readonly liveWidget = this.methods.liveWidget
  readonly widget = this.methods.widget
  readonly plugins = createActionsClient((name, input, options?: CallOptions) =>
    this.call({ method: `plugins.${name}`, input }, options)) as PluginNamespaces

  private queryHistory<T>(query: object, options?: CallOptions): Promise<T> {
    return this.call({ ...query, method: "history.query" }, options)
  }

  private searchHistory(query: HistorySearchQuery, options?: CallOptions): Promise<HistorySearchPage> {
    return this.call({
      ...query,
      method: "history.search",
      ...timeRange(query.from, query.to),
    }, options)
  }

  /** Durable JSON cache stored by the NewsNext daemon, separate from history. */
  readonly cache = {
    getMany: async <T extends JsonValue>(query: CacheGetQuery, options?: CallOptions): Promise<Record<string, CacheEntry<T>>> => {
      const result = await this.invoke<{ entries: Record<string, CacheEntry<T>> }>("cache.getMany", query, options)
      return result.entries
    },
    putMany: (query: CachePutQuery, options?: CallOptions): Promise<{ stored: number }> =>
      this.invoke("cache.putMany", query, options),
    getOrComputeMany: async <T extends JsonValue>(query: CacheComputeQuery<T>, options?: CallOptions): Promise<Record<string, T>> => {
      const keys = [...new Set(query.keys)]
      const cached = await this.cache.getMany<T>({ namespace: query.namespace, keys }, options)
      const missing = keys.filter(key => !Object.hasOwn(cached, key))
      const values = Object.create(null) as Record<string, T>
      for (const key of keys) {
        if (Object.hasOwn(cached, key)) values[key] = cached[key]!.value
      }
      if (missing.length) {
        const computed = await query.compute(missing)
        for (const key of missing) {
          if (!Object.hasOwn(computed, key) || computed[key] === undefined) throw new Error(`Cache computation omitted key: ${key}`)
          values[key] = computed[key]!
        }
        await this.cache.putMany({
          namespace: query.namespace,
          entries: missing.map(key => ({ key, value: values[key]! })),
          ttlMs: query.ttlMs,
        }, options)
      }
      return values
    },
  }

  readonly history = {
    /** Read the latest retained items, optionally filtering titles and selecting a scope. */
    latest: (query: HistoryLatestQuery = {}, options?: CallOptions): Promise<HistorySearchPage> => {
      return this.searchHistory({ ...query, keyword: query.keyword ?? "", searchIn: "title" }, options)
    },
    /** Search titles or all textual item fields within optional Board and LiveCard scopes. */
    search: (query: HistorySearchQuery, options?: CallOptions): Promise<HistorySearchPage> => {
      return this.searchHistory(query, options)
    },
    /** One metadata page; use datasets() to collect all pages. */
    datasetPage: (query: DatasetQuery = {}, options?: CallOptions): Promise<DatasetPage> => {
      return this.queryHistory({ ...query, ...timeRange(query.from, query.to), type: "datasets" }, options)
    },
    datasets: async (query: Omit<DatasetQuery, "cursor" | "limit"> = {}, options?: CallOptions): Promise<Dataset[]> => {
      const datasets: Dataset[] = []
      const seen = new Set<string>()
      const cursors = new Set<string>()
      let cursor: string | undefined
      do {
        const page = await this.history.datasetPage({ ...query, cursor, limit: 250 }, options)
        for (const dataset of page.datasets) {
          if (!seen.has(dataset.id)) datasets.push(dataset)
          seen.add(dataset.id)
        }
        if (!page.hasMore) return datasets
        if (!page.nextCursor || cursors.has(page.nextCursor)) throw new NewsNextError("SDK_PROTOCOL_ERROR", "Dataset cursor did not advance")
        cursor = page.nextCursor
        cursors.add(cursor)
      } while (true)
    },
    observations: (query: ObservationQuery, options?: CallOptions): Promise<ObservationPage> => {
      const cursor = query.cursor === undefined ? undefined : historyTime(query.cursor)
      return this.queryHistory({ ...query, ...timeRange(query.from, query.to), cursor, type: "observations" }, options)
    },
    get: (query: ObservationGetQuery, options?: CallOptions): Promise<ObservationResult> => {
      return this.queryHistory({ ...query, type: "get", observedAt: historyTime(query.observedAt) }, options)
    },
    compare: (query: CompareQuery, options?: CallOptions): Promise<Comparison> => {
      const { from: before, to: after } = timeRange(query.before, query.after)
      return this.queryHistory({ type: "compare", datasetId: query.datasetId, before, after }, options)
    },
    /**
     * Stream full observations in ascending time order with inclusive bounds.
     * The first page fixes the upper timestamp. Incomplete history throws.
     */
    export: (query: ExportQuery, options?: CallOptions): AsyncGenerator<Observation> => {
      return this.stream({ method: "history.export", datasetId: query.datasetId, ...timeRange(query.from, query.to) }, options)
    },
  }
}
