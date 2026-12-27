import { expect, it } from "bun:test"
import { parseWordCloudRows } from "./word-cloud-data"

it("preserves input order, normalizes numeric labels and bounds layout work", () => {
  const words = Array.from({ length: 501 }, (_, index) => ({ label: index, value: index }))
  const rows = parseWordCloudRows(words)
  expect(rows).toHaveLength(500)
  expect(rows[0]).toEqual({ label: "0", value: 0 })
  expect(rows.at(-1)).toEqual({ label: "499", value: 499 })
})

it("rejects invalid labels and non-finite or negative weights", () => {
  expect(() => parseWordCloudRows({ rows: [] })).toThrow("array")
  expect(() => parseWordCloudRows([{ label: null, value: 1 }])).toThrow("label")
  for (const value of [-1, Infinity, NaN, "1"])
    expect(() => parseWordCloudRows([{ label: "AI", value }])).toThrow("non-negative")
})
