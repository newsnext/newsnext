export function normalizeInformation(value: Record<string, unknown>): Record<string, unknown> {
  const result = withoutEmptyValues(value)
  if (typeof result.title === "string") result.title = [result.title]
  if (Array.isArray(result.title) && result.title.length) {
    const title = result.title.flatMap((part): unknown[] => {
      if (part === undefined || part === null || part === "") return []
      if (!isRecord(part)) return [part]
      const entity = withoutEmptyValues(part)
      return entity.name === undefined && Object.keys(entity).every(key => ["id", "icon", "url"].includes(key)) ? [] : [entity]
    })
    if (title.length) result.title = title
    else delete result.title
  }
  if (isRecord(result.info)) {
    const normalize = (entry: unknown): unknown => {
      if (Array.isArray(entry)) return entry.map(normalize).filter(entry => entry !== undefined)
      if (!isRecord(entry)) return entry === null || entry === undefined || entry === "" ? undefined : entry
      const fact = withoutEmptyValues(entry)
      if ("value" in entry) {
        if (entry.text === "") fact.text = ""
        return fact.value === undefined ? undefined : fact
      }
      // Optional upstream entities with missing names are omitted as a whole.
      return fact.name === undefined && Object.keys(fact).every(key => ["id", "icon", "url"].includes(key)) ? undefined : fact
    }
    const info = Object.fromEntries(Object.entries(result.info).flatMap(([key, entry]) => {
      const fact = normalize(entry)
      return fact === undefined || (Array.isArray(fact) && !fact.length) ? [] : [[key, fact]]
    }))
    if (Object.keys(info).length) result.info = info
    else delete result.info
  }
  return result
}

export function withoutEmptyValues(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== null && entry !== ""),
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

const blockedKeys = new Set(["__proto__", "constructor", "prototype"])

/** Only structural entity/value groups are traversed; extraction leaves stay opaque. */
export function informationFieldEntries<T>(key: string, value: unknown): { path: string[], field: T }[] {
  if (value === undefined) return []
  if (key === "title" && Array.isArray(value)) {
    return value.flatMap((part, index) => part && typeof part === "object" && "name" in part
      ? Object.entries(part).filter(([, leaf]) => leaf !== undefined).map(([name, field]) => ({ path: [key, String(index), name], field: field as T }))
      : [{ path: [key, String(index)], field: part as T }])
  }
  if (!["info", "stats", "mark", "content"].includes(key)) return [{ path: [key], field: value as T }]
  return Object.entries(value as object).flatMap(([name, field]) => {
    if (blockedKeys.has(name)) throw new TypeError(`Invalid information key: ${name}`)
    if (field === undefined) return []
    if (key !== "info" || !field || typeof field !== "object") return [{ path: [key, name], field: field as T }]
    if ("items" in field && "fields" in field) {
      return Object.entries(field.fields as object).map(([part, value]) => ({ path: [key, name, "fields", part], field: value as T }))
    }
    if (!("name" in field) && !("value" in field)) return [{ path: [key, name], field: field as T }]
    return Object.entries(field).filter(([part, value]) => part !== "hidden" && value !== undefined).map(([part, value]) => {
      if (!["id", "name", "url", "value", "text", "icon"].includes(part)) throw new TypeError(`Invalid info property: ${part}`)
      return { path: [key, name, part], field: value as T }
    })
  })
}
