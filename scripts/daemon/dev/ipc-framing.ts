import { Buffer } from "node:buffer"
import { endianness } from "node:os"

export const MAX_IPC_BYTES = 64 * 1024 * 1024
const littleEndian = endianness() === "LE"
export function encodeFrame(value: unknown, limit = MAX_IPC_BYTES): Buffer {
  const json = JSON.stringify(value)
  if (json === undefined) throw new Error("Frame must be JSON-serializable")
  const payload = Buffer.from(json)
  if (payload.length > limit) throw new Error("Message exceeds size limit")
  const header = Buffer.allocUnsafe(4)
  if (littleEndian) header.writeUInt32LE(payload.length)
  else header.writeUInt32BE(payload.length)
  return Buffer.concat([header, payload])
}
export class FrameDecoder {
  private chunks: Buffer[] = []
  private size = 0
  private expected: number | undefined
  private header = Buffer.alloc(4)
  private headerSize = 0
  readonly limit: number
  constructor(limit = MAX_IPC_BYTES) {
    this.limit = limit
  }

  push(chunk: Buffer): unknown[] {
    const result: unknown[] = []
    while (chunk.length) {
      if (this.expected === undefined) {
        const n = Math.min(4 - this.headerSize, chunk.length)
        chunk.copy(this.header, this.headerSize, 0, n)
        this.headerSize += n
        chunk = chunk.subarray(n)
        if (this.headerSize < 4) continue
        this.expected = littleEndian ? this.header.readUInt32LE() : this.header.readUInt32BE()
        if (this.expected > this.limit || !this.expected) throw new Error("Invalid frame length")
      }
      const n = Math.min(this.expected - this.size, chunk.length)
      this.chunks.push(chunk.subarray(0, n))
      this.size += n
      chunk = chunk.subarray(n)
      if (this.size === this.expected) {
        result.push(JSON.parse(Buffer.concat(this.chunks, this.size).toString("utf8")))
        this.chunks = []
        this.size = 0
        this.expected = undefined
        this.headerSize = 0
      }
    }
    return result
  }

  end() {
    if (this.headerSize || this.size || this.expected !== undefined) throw new Error("Truncated message")
  }
}
