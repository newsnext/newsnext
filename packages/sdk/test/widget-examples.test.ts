import { expect, it } from "bun:test"

it("the word cloud example extracts text and entity names from ordered titles", async () => {
  const example = new URL("../../../skills/newsnext-sdk/references/examples/word-cloud-widget/data.mjs", import.meta.url)
  const { default: load } = await import(example.href)
  expect(load({ queries: { recent: { items: [
    { value: { title: ["Alpha", { name: "Beta", url: "https://example.com/entity" }] } },
    { value: { title: ["Alpha"] } },
    { value: {} },
  ] } } })).toEqual({ cloud: { rows: [
    { label: "alpha", value: 2 },
    { label: "beta", value: 1 },
  ] } })
})
