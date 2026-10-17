import type { Readable, Writable } from "node:stream"
import type { HostToExtension } from "../vendor/native-protocol.ts"
import type { Config } from "./config.ts"
import { Buffer } from "node:buffer"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import { createConnection } from "node:net"
import process from "node:process"
import { extensionToHostSchema, nativeHelloSchema, parseHostMessage } from "../vendor/native-protocol.ts"
import { DAEMON_VERSION, PROTOCOL_VERSION } from "./config.ts"
import { ensureDesktop } from "./desktop.ts"
import { errorInfo } from "./errors.ts"
import { encodeFrame, FrameDecoder } from "./framing.ts"
import { ensureDaemon } from "./service.ts"
import { parseNative } from "./validation.ts"

const MAX_NATIVE_OUTPUT = 1024 * 1024
export async function nativeWrite(output: Writable, envelope: unknown) {
  const serialized = JSON.stringify(envelope)
  const payload = Buffer.from(serialized)
  const write = async (value: unknown) => {
    if (!output.write(encodeFrame(value, MAX_NATIVE_OUTPUT))) await once(output, "drain")
  }
  if (payload.length <= MAX_NATIVE_OUTPUT) {
    await write(envelope)
    return
  }
  if (payload.length > 64 * 1024 * 1024) throw new Error("Native message exceeds size limit")
  const transferId = randomUUID()
  const chunks: string[] = []
  // Split by encoded bytes without splitting a UTF-8 codepoint.
  for (let start = 0; start < payload.length;) {
    let end = Math.min(payload.length, start + 256 * 1024)
    while (end < payload.length && (payload[end]! & 0xC0) === 0x80) end--
    chunks.push(payload.subarray(start, end).toString("utf8"))
    start = end
  }
  for (const [index, data] of chunks.entries()) await write({ type: "chunk", transferId, index, total: chunks.length, data })
}
export async function nativeHost(config: Config, entrypoint: string, ipcName: string, input: Readable = process.stdin, output: Writable = process.stdout) {
  const decoder = new FrameDecoder()
  const messages: unknown[] = []
  const waits: ((value: unknown) => void)[] = []
  let ended = false
  let failure: Error | undefined
  let inputBytes = 0
  const receive = (value: unknown) => {
    const resolve = waits.shift()
    if (resolve) {
      resolve(value)
    } else {
      inputBytes += (value === undefined ? 0 : Buffer.byteLength(JSON.stringify(value)))
      if (inputBytes > 64 * 1024 * 1024) throw new Error("Native input queue exceeds 64 MiB")
      messages.push(value)
    }
  }
  const dataListener = (chunk: Buffer) => {
    try {
      for (const message of decoder.push(chunk)) receive(message)
      if (messages.length > 64) throw new Error("Native input queue is full")
    } catch (error) {
      failure = error as Error
      receive(undefined)
      input.pause()
    }
  }
  const endListener = () => {
    try {
      decoder.end()
    } catch (error) {
      failure = error as Error
    }
    ended = true
    receive(undefined)
  }
  input.on("data", dataListener)
  input.on("end", endListener)
  input.on("error", (error) => {
    failure = error
    ended = true
    receive(undefined)
  })
  const next = () => messages.length
    ? (() => {
        const value = messages.shift()
        inputBytes -= (value === undefined ? 0 : Buffer.byteLength(JSON.stringify(value)))
        return Promise.resolve(value)
      })()
    : failure ? Promise.reject(failure) : ended ? Promise.resolve(undefined) : new Promise(resolve => waits.push(resolve))
  let socket: ReturnType<typeof createConnection> | undefined
  let writeQueue: Promise<void> = Promise.resolve()
  const write = (value: HostToExtension) => {
    writeQueue = writeQueue.then(() => nativeWrite(output, value))
    return writeQueue
  }
  try {
    const hello = parseNative(nativeHelloSchema, await next())
    if (hello.type !== "hello") throw new Error("First native message must be hello")
    if (hello.protocolVersion !== PROTOCOL_VERSION) {
      await write({ type: "error", requestId: null, code: "PROTOCOL_INCOMPATIBLE", message: `Unsupported protocol version ${hello.protocolVersion}; expected ${PROTOCOL_VERSION}` })
      return
    }
    await write({ type: "initializing", protocolVersion: PROTOCOL_VERSION, daemonVersion: DAEMON_VERSION, pid: process.pid, progress: null, logs: [] })
    if (!await ensureDesktop(config, entrypoint))
      await ensureDaemon(config, entrypoint, ipcName)
    socket = createConnection(config.endpoint)
    await once(socket, "connect")
    socket.write(encodeFrame({ ...hello, type: "register" }))
    const peerDecoder = new FrameDecoder()
    let bufferedBytes = 0
    const daemonClosed = new Promise<void>((resolve, reject) => {
      socket!.on("data", (chunk) => {
        try {
          for (const message of peerDecoder.push(chunk)) {
            bufferedBytes += Buffer.byteLength(JSON.stringify(message))
            if (bufferedBytes > 64 * 1024 * 1024) throw new Error("Native output queue is full")
            void write(parseHostMessage(message)).then(() => {
              bufferedBytes -= Buffer.byteLength(JSON.stringify(message))
            }, reject)
          }
        } catch (error) {
          reject(error)
          socket!.destroy()
        }
      })
      socket!.on("end", () => {
        try {
          peerDecoder.end()
          resolve()
        } catch (error) {
          reject(error)
        }
      })
      socket!.on("error", reject)
      socket!.on("close", resolve)
    })
    const pump = (async () => {
      while (true) {
        const value = await next()
        if (value === undefined) {
          if (failure) throw failure
          return
        }
        const frame = parseNative(extensionToHostSchema, value)
        if (frame.type !== "rpc") throw new Error("Expected native RPC message")
        if (!socket!.write(encodeFrame(frame))) await once(socket!, "drain")
      }
    })()
    await Promise.race([pump, daemonClosed])
    socket.destroy()
    await writeQueue
  } catch (error) {
    await write({ type: "error", requestId: null, code: errorInfo(error).code, message: errorInfo(error).message }).catch(() => {})
  } finally {
    socket?.destroy()
    input.off("data", dataListener)
    input.off("end", endListener)
    input.pause()
  }
}
