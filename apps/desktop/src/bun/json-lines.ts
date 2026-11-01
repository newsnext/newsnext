import type { Message } from "./control.gen.ts"
import { Buffer } from "node:buffer"

/** Bound incomplete frames before they can grow into an unbounded string. */
export class JsonLineDecoder {
  private buffer = Buffer.alloc(0)
  push(chunk: Buffer): Message[] {
    const messages: Message[] = []
    while (chunk.length) {
      const boundary = chunk.indexOf(10)
      const length = boundary < 0 ? chunk.length : boundary
      if (this.buffer.length + length >= 1024 * 1024) throw new Error("Desktop control frame exceeds size limit")
      this.buffer = Buffer.concat([this.buffer, chunk.subarray(0, length)])
      if (boundary < 0) break
      const message = JSON.parse(this.buffer.toString("utf8")) as Message
      if (!message || !["request", "response"].includes(message.kind) || !Number.isSafeInteger(message.id) || message.id! < 1) throw new Error("Invalid desktop control frame")
      messages.push(message)
      this.buffer = Buffer.alloc(0)
      chunk = chunk.subarray(boundary + 1)
    }
    return messages
  }
}
