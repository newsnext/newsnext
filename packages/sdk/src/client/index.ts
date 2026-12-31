import type { ActionsClient } from "../actions/client.js"
import type { AllActionContract } from "../actions/index.js"
import type { HelpQuery, MethodHelp, MethodSummary, CacheComputeQuery, CacheEntry, CacheGetQuery, CachePutQuery, CallOptions, ChangesPage, CollectedPage, HistoryWindowQuery, CompareQuery, Comparison, Dataset, DatasetPage, DatasetQuery, ExportQuery, HistoryLatestQuery, HistorySearchPage, HistorySearchQuery, JsonObject, JsonValue, Observation, ObservationGetQuery, ObservationPage, ObservationQuery, ObservationResult, Status } from "./types.js"
import { createActionsClient, createPluginClient } from "../actions/client.js"
import { historyTime, NewsNextError, singleResponse, timeRange } from "./protocol.js"

export type SdkTransport = (request: object, options: CallOptions) => AsyncGenerator<unknown>

type ModuleName = Exclude<keyof NewsNextClient, "status" | "help" | "plugins">
type PluginNamespaces = Record<string, Record<string, (input?: JsonObject, options?: CallOptions) => Promise<JsonValue>>>

type BuiltinMethods = ActionsClient<readonly AllActionContract[], CallOptions>

function inputError(path: string, message: string, details?: NewsNextError) {
  return new NewsNextError("INVALID_PARAMS", `${message}\nSee client.help({ path: ${JSON.stringify(path)}, schema: true })`, details)
}

function historyQuery(type: string, query: object, fields: object) {
  if ("type" in query) throw new NewsNextError("INVALID_PARAMS", "Omit type. The history method selects the operation.")
  return { ...query, ...fields, type, method: "history.query" }
}

export class NewsNextClient {
  readonly board: BuiltinMethods["board"]
  readonly source: BuiltinMethods["source"]
  readonly feed: BuiltinMethods["feed"]
  readonly liveCard: BuiltinMethods["liveCard"]
  readonly liveWidget: BuiltinMethods["liveWidget"]
  readonly widget: BuiltinMethods["widget"]
  declare readonly status: (input?: Record<string, never>, options?: CallOptions) => Promise<Status>

  readonly #options: CallOptions
  readonly #transport: SdkTransport

  constructor(options: CallOptions, transport: SdkTransport, scope: "trusted" | "loader" | "view" = "trusted") {
    this.#options = { ...options }
    this.#transport = transport
    const methods = createActionsClient<readonly AllActionContract[], CallOptions>(this.#invoke.bind(this), scope)
    this.board = methods.board
    this.source = methods.source
    this.feed = methods.feed
    this.liveCard = methods.liveCard
    this.liveWidget = methods.liveWidget
    this.widget = methods.widget
    this.help = this.help.bind(this)
    if (scope === "trusted") this.status = (input = {}, options) => this.#invoke("status", input, options)
  }

  // Only the client knows the public name of helpers sharing the same RPC.
  async* #stream<T>(path: string, input: unknown, options?: CallOptions, prepare?: (method: string) => object): AsyncGenerator<T> {
    try {
      if (!input || typeof input !== "object" || Array.isArray(input)) throw new NewsNextError("INVALID_PARAMS", "Expected an object.")
      const request = prepare ? prepare(path) : { ...input, method: path }
      yield* this.#transport(request, {
        timeoutMs: options?.timeoutMs ?? this.#options.timeoutMs,
        signal: options?.signal ?? this.#options.signal,
      }) as AsyncGenerator<T>
    } catch (error) {
      if (!(error instanceof NewsNextError) || error.code !== "INVALID_PARAMS") throw error
      throw inputError(path, error.message, error)
    }
  }

  #invoke<T>(path: string, input: unknown, options?: CallOptions, prepare?: (method: string) => object): Promise<T> {
    return singleResponse<T>(this.#stream(path, input, options, prepare))
  }

  /** Discover available modules, list a module's methods or inspect one call. */
  help(query?: HelpQuery & { path?: "" | "plugins" }, options?: CallOptions): Promise<string[]>
  help(query: HelpQuery & { path: "status" | "help" | `${ModuleName}.${string}` | `plugins.${string}.${string}` }, options?: CallOptions): Promise<MethodHelp | null>
  help(query: HelpQuery & { path: ModuleName | `plugins.${string}` }, options?: CallOptions): Promise<MethodSummary[] | null>
  help(query?: HelpQuery, options?: CallOptions): Promise<string[] | MethodSummary[] | MethodHelp | null>
  help(query: HelpQuery = {}, options?: CallOptions): Promise<string[] | MethodSummary[] | MethodHelp | null> {
    return this.#invoke("help", query, options)
  }

  readonly plugins = createPluginClient((name, input, options?: CallOptions) =>
    this.#invoke(`plugins.${name}`, input, options, method => ({ method, input }))) as PluginNamespaces

  #datasetPage(query: DatasetQuery, options?: CallOptions, page?: Pick<DatasetQuery, "cursor" | "limit">): Promise<DatasetPage> {
    return this.#invoke(page ? "history.datasets" : "history.datasetPage", query, options, () => {
      if (page && ("cursor" in query || "limit" in query))
        throw new NewsNextError("INVALID_PARAMS", "Use client.history.datasetPage() for cursor or limit.")
      return historyQuery("datasets", query, { ...page, ...timeRange(query.from, query.to) })
    })
  }

  /** Durable JSON cache stored by the NewsNext daemon, separate from history. */
  readonly cache = {
    getMany: async <T extends JsonValue>(query: CacheGetQuery, options?: CallOptions): Promise<Record<string, CacheEntry<T>>> => {
      const result = await this.#invoke<{ entries: Record<string, CacheEntry<T>> }>("cache.getMany", query, options)
      return result.entries
    },
    putMany: (query: CachePutQuery, options?: CallOptions): Promise<{ stored: number }> =>
      this.#invoke("cache.putMany", query, options),
    getOrComputeMany: async <T extends JsonValue>(query: CacheComputeQuery<T>, options?: CallOptions): Promise<Record<string, T>> => {
      const path = "cache.getOrComputeMany"
      if (!Array.isArray(query?.keys) || typeof query.compute !== "function")
        throw inputError(path, "Provide a keys array and a compute callback.")
      const { compute, ttlMs, ...lookup } = query
      const keys = [...new Set(lookup.keys)]
      const { entries: cached } = await this.#invoke<{ entries: Record<string, CacheEntry<T>> }>(path, query, options, () => ({
        ...lookup,
        keys,
        method: "cache.getMany",
      }))
      const missing = keys.filter(key => !Object.hasOwn(cached, key))
      const values = Object.create(null) as Record<string, T>
      for (const key of keys) {
        if (Object.hasOwn(cached, key)) values[key] = cached[key]!.value
      }
      if (missing.length) {
        const computed = await compute.call(query, missing)
        for (const key of missing) {
          if (!computed || !Object.hasOwn(computed, key) || computed[key] === undefined) throw inputError(path, `Cache computation omitted key: ${key}`)
          values[key] = computed[key]!
        }
        await this.#invoke(path, query, options, () => ({
          method: "cache.putMany",
          namespace: lookup.namespace,
          entries: missing.map(key => ({ key, value: values[key]! })),
          ttlMs,
        }))
      }
      return values
    },
  }

  readonly history = {
    /** Read the latest retained items, optionally filtering titles and selecting a scope. */
    latest: (query: HistoryLatestQuery = {}, options?: CallOptions): Promise<HistorySearchPage> =>
      this.#invoke("history.latest", query, options, () => {
        if ("searchIn" in query) throw new NewsNextError("INVALID_PARAMS", "Use client.history.search() to specify searchIn.")
        return { ...query, ...timeRange(query.from, query.to), method: "history.search" }
      }),
    /** Search titles or all textual item fields within optional Board and LiveCard scopes. */
    search: (query: HistorySearchQuery, options?: CallOptions): Promise<HistorySearchPage> =>
      this.#invoke("history.search", query, options, (method) => {
        if (typeof query.keyword !== "string" || !query.keyword.trim()) throw new NewsNextError("INVALID_PARAMS", "Provide a non-empty keyword. Use client.history.latest() for an unfiltered list.")
        return { ...query, ...timeRange(query.from, query.to), method }
      }),
    /** Read observations by collection time, including repeats and undated items. */
    collected: (query: HistoryWindowQuery, options?: CallOptions): Promise<CollectedPage> =>
      this.#invoke("history.collected", query, options, method => ({ ...query, ...timeRange(query.from, query.to), method })),
    /** Compare the first and last observations in the window for each dataset with at least two. */
    changes: (query: HistoryWindowQuery, options?: CallOptions): Promise<ChangesPage> =>
      this.#invoke("history.changes", query, options, method => ({ ...query, ...timeRange(query.from, query.to), method })),
    /** One metadata page. Use datasets() to collect all pages. */
    datasetPage: (query: DatasetQuery = {}, options?: CallOptions): Promise<DatasetPage> =>
      this.#datasetPage(query, options),
    datasets: async (query: Omit<DatasetQuery, "cursor" | "limit"> = {}, options?: CallOptions): Promise<Dataset[]> => {
      const datasets: Dataset[] = []
      const seen = new Set<string>()
      const cursors = new Set<string>()
      let cursor: string | undefined
      do {
        const page = await this.#datasetPage(query, options, { cursor, limit: 250 })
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
    observations: (query: ObservationQuery, options?: CallOptions): Promise<ObservationPage> =>
      this.#invoke("history.observations", query, options, () => historyQuery("observations", query, {
        ...timeRange(query.from, query.to),
        cursor: query.cursor === undefined ? undefined : historyTime(query.cursor, "cursor"),
      })),
    get: (query: ObservationGetQuery, options?: CallOptions): Promise<ObservationResult> =>
      this.#invoke("history.get", query, options, () => historyQuery("get", query, {
        observedAt: historyTime(query.observedAt, "observedAt"),
      })),
    compare: (query: CompareQuery, options?: CallOptions): Promise<Comparison> =>
      this.#invoke("history.compare", query, options, () => historyQuery("compare", query, {
        before: historyTime(query.before, "before"),
        after: historyTime(query.after, "after"),
      })),
    /**
     * Stream full observations in ascending time order with inclusive bounds.
     * The first page fixes the upper timestamp. Incomplete history throws.
     */
    export: (query: ExportQuery, options?: CallOptions): AsyncGenerator<Observation> =>
      this.#stream("history.export", query, options, (method) => {
        const { datasetId, from, to, ...extra } = query
        const [field] = Object.keys(extra)
        if (field !== undefined) throw new NewsNextError("INVALID_PARAMS", `Unsupported field '${field}'. Use client.history.observations() for pagination.`)
        return { method, datasetId, ...timeRange(from, to) }
      }),
  }
}
