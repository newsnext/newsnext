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
