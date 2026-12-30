import { expect, it } from "bun:test"
import { previewMetadata } from "./preview-entry"

it("keeps the source title from History rows with LiveCard overrides", () => {
  const title = ["News", { name: "Technology", id: "topic:tech", icon: "/tech.png", url: "/tech" }]
  for (const key of ["badge", "desc", "home"]) {
    const metadata = { title, [key]: "custom" }
    expect(previewMetadata(metadata)?.title).toBe(title)
  }
})

it("reads only the title and icon without scanning the rest of the Widget data", () => {
  const metadata = {
    title: "Source",
    icon: "/logo.svg",
    get info() {
      throw new Error("Preview must not read Feed info")
    },
  }
  expect(previewMetadata(metadata)).toEqual({ title: ["Source"], icon: "/logo.svg" })
  expect(metadata.title).toBe("Source")
})

it("falls back independently for empty or malformed title and icon values", () => {
  for (const title of [
    [],
    [" "],
    [{ name: "" }],
    [null],
    [{ name: 1 }],
    { name: "invalid" },
    [{ name: "Source", id: {} }],
    [{ name: "Source", url: 2 }],
    [{ name: "Source", icon: [] }],
  ]) {
    expect(previewMetadata({ title, icon: "/logo.svg" })).toStrictEqual({ title: undefined, icon: "/logo.svg" })
  }
  for (const icon of [null, {}, "", " "]) {
    expect(previewMetadata({ title: "Source", icon })).toStrictEqual({ title: ["Source"], icon: undefined })
  }
  for (const metadata of [null, [], { title: [null] }, { title: [{ name: 1 }] }, { icon: {} }, { info: { author: { name: {} } } }]) {
    expect(previewMetadata(metadata)).toBeUndefined()
  }
})
