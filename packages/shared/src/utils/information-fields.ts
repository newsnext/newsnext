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
