import { Buffer } from "node:buffer"
import { describe, expect, it } from "vitest"
import { encodeFrame, FrameDecoder } from "../src/tooling/framing.ts"

describe("native framing", () => {
  const values = [{ title: "新闻🌍" }, { done: true }]
  const bytes = Buffer.concat(values.map(value => encodeFrame(value)))

  it.each(Array.from({ length: bytes.length + 1 }, (_, split) => split))("decodes combined UTF-8 frames split at byte %i", (split) => {
    const decoder = new FrameDecoder()
    const messages = [...decoder.push(bytes.subarray(0, split)), ...decoder.push(bytes.subarray(split))]
    expect(messages).toStrictEqual(values)
    expect(() => decoder.end()).not.toThrow()
  })

  it("decodes frames one byte at a time", () => {
    const decoder = new FrameDecoder()
    const messages: unknown[] = []
    for (const byte of bytes) messages.push(...decoder.push(Buffer.from([byte])))
    expect(messages).toStrictEqual(values)
    expect(() => decoder.end()).not.toThrow()
  })

  it.each([1, 2, 3, 4, 5])("rejects an incomplete frame with %i bytes", (size) => {
    const decoder = new FrameDecoder()
    decoder.push(encodeFrame({ a: 1 }).subarray(0, size))
    expect(() => decoder.end()).toThrow(/Truncated/)
  })

  it("enforces limits on UTF-8 bytes and accepts the exact boundary", () => {
    const value = "新闻🌍"
    const limit = Buffer.byteLength(JSON.stringify(value))
    const frame = encodeFrame(value, limit)
    expect(new FrameDecoder(limit).push(frame)).toStrictEqual([value])
    expect(() => encodeFrame(value, limit - 1)).toThrow(/size/)
    expect(() => new FrameDecoder(limit - 1).push(frame)).toThrow(/length/)
  })

  it("rejects zero-length frames", () => {
    expect(() => new FrameDecoder().push(Buffer.alloc(4))).toThrow(/length/)
  })

  it("rejects malformed JSON payloads", () => {
    const frame = encodeFrame(null)
    frame.fill(0x78, 4)
    expect(() => new FrameDecoder().push(frame)).toThrow(SyntaxError)
  })

  it.each([undefined, () => {}, Symbol("frame")])("rejects non-serializable top-level values (%#)", (value) => {
    expect(() => encodeFrame(value)).toThrow(/JSON-serializable/)
  })
})
