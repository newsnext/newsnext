type Parameter = string | number | boolean
type SearchParams = string | URLSearchParams | readonly (readonly [string, string])[] | Record<string, Parameter | readonly Parameter[] | null | undefined>
type Query = [key: string, value: string | null][]

export interface FetchOptions extends Omit<RequestInit, "headers"> {
  headers?: HeadersInit | Record<string, string | null | undefined>
  searchParams?: SearchParams
  json?: unknown
  timeout?: number | false
  retry?: number
  throwHttpErrors?: boolean
  /** Injected transports receive one normalized Request and own their timeout and retry policy. */
  fetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
}

export interface FetchDefaults extends Omit<FetchOptions, "headers" | "searchParams"> {
  headers?: Headers
  searchParams?: Query
}

function mergeHeaders(defaults: Headers | undefined, input: Headers | undefined, headers: FetchOptions["headers"]) {
  if (!headers && !input) return defaults
  const result = new Headers(defaults)
  input?.forEach((value, key) => result.set(key, value))
  if (headers instanceof Headers || Array.isArray(headers)) {
    new Headers(headers).forEach((value, key) => result.set(key, value))
  } else if (headers) {
    for (const [key, value] of Object.entries(headers)) {
      if (value === null) result.delete(key)
      else if (value !== undefined) result.set(key, value)
    }
  }
  return result
}

// Keep the order of repeated parameters. A null entry masks a URL parameter
// even if the deletion was specified several extend() calls earlier.
function mergeQuery(defaults: Query | undefined, values: SearchParams | undefined): Query | undefined {
  if (values === undefined) return defaults
  const next: Query = []
  if (typeof values === "string" || values instanceof URLSearchParams) {
    new URLSearchParams(values).forEach((value, key) => next.push([key, value]))
  } else if (Array.isArray(values)) {
    for (const pair of values) {
      if (pair.length !== 2) throw new TypeError("Expected a query parameter pair")
      next.push([String(pair[0]), String(pair[1])])
    }
  } else {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) continue
      if (value === null || (Array.isArray(value) && !value.length)) next.push([key, null])
      else if (Array.isArray(value)) for (const part of value) next.push([key, String(part)])
      else next.push([key, String(value)])
    }
  }
  if (!defaults?.length) return next
  const keys = new Set(next.map(([key]) => key))
  return [...defaults.filter(([key]) => !keys.has(key)), ...next]
}

function applyQuery(input: string | URL, query: Query) {
  const url = new URL(input)
  const keys = new Set<string>()
  const params = new URLSearchParams()
  for (const [key, value] of query) {
    keys.add(key)
    if (value !== null) params.append(key, value)
  }
  // Re-encoding unrelated fields can break pre-signed URLs.
  const kept = url.search.slice(1).split("&").filter((field) => {
    if (!field) return false
    const name = field.split("=", 1)[0]!
    const key = new URLSearchParams(`key=${name}`).get("key")!
    return !keys.has(key)
  })
  const added = params.toString()
  if (added) kept.push(added)
  url.search = kept.join("&")
  return url
}

export function mergeOptions(defaults: FetchDefaults, options: FetchOptions, input?: Request): FetchDefaults {
  const { headers, searchParams, signal, body, json, ...rest } = options
  if (body != null && json !== undefined) throw new TypeError("Choose either json or body")
  // An explicit { fetch: globalThis.fetch } must never silently select a
  // credentialed transport when the runtime disables direct HTTP.
  if ("fetch" in rest && rest.fetch === undefined && typeof globalThis.fetch !== "function")
    throw new TypeError("The requested fetch transport is unavailable")
  const result = { ...defaults, ...Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined)) }
  result.headers = mergeHeaders(defaults.headers, input?.headers, headers)
  result.searchParams = mergeQuery(defaults.searchParams, searchParams)
  const signals = [defaults.signal, input?.signal, signal].filter((s): s is AbortSignal => s != null)
  result.signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0]
  if (json !== undefined || body !== undefined) {
    result.json = json
    result.body = body
  }
  return result
}

export function prepareFetch(input: RequestInfo | URL, defaults: FetchDefaults, options: FetchOptions) {
  const original = input instanceof Request ? input : undefined
  const {
    searchParams,
    json,
    timeout = 10000,
    retry,
    throwHttpErrors = true,
    fetch: send = globalThis.fetch,
    ...init
  } = mergeOptions(defaults, options, original)
  init.signal?.throwIfAborted()
  if (timeout !== false && (!Number.isInteger(timeout) || timeout < 1 || timeout > 2147483647)) throw new RangeError("Invalid fetch timeout")
  if (retry !== undefined && (!Number.isInteger(retry) || retry < 0 || retry > 63)) throw new RangeError("Invalid fetch retry count")
  if (typeof throwHttpErrors !== "boolean") throw new TypeError("throwHttpErrors must be a boolean")
  if (typeof send !== "function") throw new TypeError("Fetch is unavailable in this environment")
  if (!original) init.credentials ??= "include"
  if (json !== undefined) {
    init.body = JSON.stringify(json)
    if (init.body === undefined) throw new TypeError("Invalid JSON request body")
    if (!init.headers?.has("content-type")) {
      init.headers = new Headers(init.headers)
      init.headers.set("content-type", "application/json")
    }
  }
  let request: Request
  if (searchParams?.length) {
    const url = applyQuery(input instanceof Request ? input.url : input, searchParams)
    request = new Request(url, original ? new Request(original, init) : init)
  } else {
    request = new Request(input, init)
  }
  return { request, send, retry, timeout, throwHttpErrors }
}
