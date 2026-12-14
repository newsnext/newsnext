export function parseSourceBaseUrl(value: string, location: string): string {
  let url: URL
  try {
    url = new URL(value)
  } catch (error) {
    throw new TypeError(`${location} must be an absolute HTTP(S) URL`, { cause: error })
  }
  if (!["http:", "https:"].includes(url.protocol) || !url.hostname || url.username || url.password) {
    throw new TypeError(`${location} must be an absolute HTTP(S) URL without credentials`)
  }
  return url.href
}

/** Resolve a completed Source URL, never a template or an arbitrary text value. */
export function resolveSourceUrl(value: string, baseUrl: string | undefined): string {
  if (!value.startsWith("/")) return value
  if (baseUrl === undefined) throw new TypeError("A URL beginning with '/' requires source.baseUrl")
  return new URL(value, baseUrl).href
}

/** Complete a declared URL/entity field after extraction, transforms and interpolation. */
export function resolveSourceField(value: unknown, path: readonly string[], baseUrl: string | undefined): unknown {
  const url = (value: unknown): unknown => Array.isArray(value)
    ? value.map(url)
    : typeof value === "string" ? resolveSourceUrl(value, baseUrl) : value
  const entity = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(entity)
    if (!value || typeof value !== "object" || !("name" in value) || !value.name) return value
    return Object.fromEntries(Object.entries(value).map(([key, value]) => [key, key === "url" || key === "icon" ? url(value) : value]))
  }
  const key = path.at(-1)
  if ((path.length === 1 && (key === "url" || key === "icon"))
    || (path[0] === "mark" && key === "src")
    || (path[0] === "content" && (key === "thumbnail" || key === "pictures"))) {
    return url(value)
  }
  if ((path[0] === "title" && path.length === 1) || (path[0] === "info" && path.length === 2)) return entity(value)
  return value
}

export function resolveSourceMetadata<T extends object>(metadata: T, baseUrl: string | undefined): T {
  return Object.fromEntries(Object.entries(metadata).map(([key, value]) => [key, key === "info" && value && typeof value === "object"
    ? Object.fromEntries(Object.entries(value).map(([name, value]) => [name, resolveSourceField(value, ["info", name], baseUrl)]))
    : resolveSourceField(value, [key], baseUrl)])) as T
}
