/** Resolve a completed Source URL, never a template or an arbitrary text value. */
export function resolveSourceUrl(value: string, baseUrl: string | undefined): string {
  if (!value.startsWith("/")) return value
  if (baseUrl === undefined) throw new TypeError("A URL beginning with '/' requires source.baseUrl")
  return new URL(value, baseUrl).href
}

export function resolveSourceMetadata<T extends object>(metadata: T, baseUrl: string | undefined): T {
  const url = (value: unknown) => typeof value === "string" ? resolveSourceUrl(value, baseUrl) : value
  const entity = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(entity)
    if (!value || typeof value !== "object" || !("name" in value) || !value.name) return value
    return Object.fromEntries(Object.entries(value).map(([key, value]) => [key, key === "url" || key === "icon" ? url(value) : value]))
  }
  return Object.fromEntries(Object.entries(metadata).map(([key, value]) => {
    if (key === "info" && value && typeof value === "object") {
      return [key, Object.fromEntries(Object.entries(value).map(([key, value]) => [key, entity(value)]))]
    }
    if (key === "title") return [key, entity(value)]
    return [key, key === "url" || key === "icon" ? url(value) : value]
  })) as T
}
