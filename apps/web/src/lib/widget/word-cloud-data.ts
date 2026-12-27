export interface WordCloudRow {
  label: string
  value: number
}

/** The element receives presentation-ready rows in display order. */
export function parseWordCloudRows(rows: unknown): WordCloudRow[] {
  if (!Array.isArray(rows)) throw new TypeError("Expected an array of words.")
  return rows.slice(0, 500).map((row: unknown, index) => {
    if (!row || typeof row !== "object" || Array.isArray(row))
      throw new TypeError(`Row ${index + 1} must be an object.`)
    const { label, value } = row as Record<string, unknown>
    if (typeof label !== "string" && !(typeof label === "number" && Number.isFinite(label)))
      throw new TypeError(`Row ${index + 1} needs a label.`)
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
      throw new TypeError(`Row ${index + 1} needs a finite non-negative value.`)
    return { label: String(label), value }
  })
}
