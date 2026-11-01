import { Buffer } from "node:buffer"
import { expect, it } from "vitest"
import { JsonLineDecoder } from "./json-lines.ts"

it("decodes fragmented UTF-8 frames and multiple messages", () => {
  const decoder = new JsonLineDecoder()
  const bytes = Buffer.from("{\"kind\":\"request\",\"id\":1,\"method\":\"打开\"}\n{\"kind\":\"response\",\"id\":2}\n")
  const frames = [...bytes].flatMap(byte => decoder.push(Buffer.from([byte])))
  expect(frames).toEqual([{ kind: "request", id: 1, method: "打开" }, { kind: "response", id: 2 }])
})

it("rejects an incomplete oversized frame before its delimiter arrives", () => {
  const decoder = new JsonLineDecoder()
  decoder.push(Buffer.alloc(1024 * 1024 - 1, 32))
  expect(() => decoder.push(Buffer.from(" "))).toThrow(/size limit/)
  expect(() => new JsonLineDecoder().push(Buffer.from("{\"kind\":\"request\",\"id\":\"bad\"}\n"))).toThrow(/Invalid desktop/)
})
