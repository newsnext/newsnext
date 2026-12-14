export function resolveFeedQuery(value: string, query: Record<string, string | number | boolean | null | undefined> | undefined): string {
  if (query === undefined || Object.keys(query).length === 0) return value
  const hashIndex = value.indexOf("#")
  const address = hashIndex < 0 ? value : value.slice(0, hashIndex)
  const hash = hashIndex < 0 ? "" : value.slice(hashIndex)
  const queryIndex = address.indexOf("?")
  const path = queryIndex < 0 ? address : address.slice(0, queryIndex)
  const params = new URLSearchParams(queryIndex < 0 ? "" : address.slice(queryIndex + 1))
  for (const [key, item] of Object.entries(query)) {
    if (item === undefined || item === null || item === "") params.delete(key)
    else params.set(key, String(item))
  }
  const search = params.toString()
  return path + (search ? `?${search}` : "") + hash
}
