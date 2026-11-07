import type { CallOptions, ClientOptions } from "../types.js"
import { spawn } from "node:child_process"
import process from "node:process"
import { StringDecoder } from "node:string_decoder"
import { NewsNextError, parseFrame, prepareRequest } from "../protocol.js"

const MAX_FRAME_LENGTH = 64 * 1024 * 1024

export async function* stream<T>(client: ClientOptions, request: object, options: CallOptions = {}): AsyncGenerator<T> {
  const signal = options.signal ?? client.signal
  signal?.throwIfAborted()
  const { payload: { timeoutMs }, serialized: input } = prepareRequest(request, options.timeoutMs ?? client.timeoutMs)
  const command = client.command ?? ["newsnext"]
  const child = spawn(command[0], [...command.slice(1), "__sdk"], { cwd: client.cwd, stdio: ["pipe", "pipe", "pipe"], detached: process.platform !== "win32", windowsHide: true })
  child.stdin.on("error", () => {})
  child.stdin.end(input)
  let stderr = ""
  let failure: Error | undefined
  const completion = new Promise<number | null>((resolve) => {
    child.once("exit", resolve)
    child.once("error", (error) => {
      failure = error
      resolve(null)
    })
  })
  const diagnostics = (async () => {
    const decoder = new StringDecoder("utf8")
    for await (const data of child.stderr) stderr = (stderr + decoder.write(data)).slice(-8192)
    stderr = (stderr + decoder.end()).slice(-8192)
  })().catch((error) => {
    failure ??= error
  })
  const kill = (): void => {
    try {
      // Kill descendants too, including those holding pipes after the CLI exits.
      if (process.platform !== "win32") process.kill(-child.pid!, "SIGKILL")
      else child.kill("SIGKILL")
    } catch { /* The process group may already have exited. */ }
  }
  const abort = (): void => {
    failure = new NewsNextError("ABORTED", "NewsNext request was aborted")
    kill()
  }
  signal?.addEventListener("abort", abort, { once: true })
  if (signal?.aborted) abort()
  let timer: ReturnType<typeof setTimeout> | undefined
  const resetTimer = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      failure = new NewsNextError("TIMEOUT", "Timed out waiting for NewsNext CLI output")
      kill()
    }, timeoutMs + 2000)
    timer.unref()
  }
  resetTimer()
  let ended = false
  try {
    let pending = ""
    const decoder = new StringDecoder("utf8")
    for await (const bytes of child.stdout) {
      const chunk = decoder.write(bytes)
      resetTimer()
      pending += chunk
      let newline = pending.indexOf("\n")
      while (newline >= 0) {
        if (failure) throw failure
        if (newline > MAX_FRAME_LENGTH) throw new NewsNextError("SDK_PROTOCOL_ERROR", "CLI frame exceeds 64 MiB")
        const line = pending.slice(0, newline)
        pending = pending.slice(newline + 1)
        newline = pending.indexOf("\n")
        if (ended) throw new NewsNextError("SDK_PROTOCOL_ERROR", "Received data after end of stream")
        const frame = parseFrame(line)
        if (frame.type === "error") throw new NewsNextError(frame.error.code, frame.error.message, frame.error)
        if (frame.type === "end") {
          ended = true
        } else {
          // Consumer work must not count toward the CLI response timeout.
          clearTimeout(timer)
          yield frame.data as T
          resetTimer()
        }
      }
      if (pending.length > MAX_FRAME_LENGTH) throw new NewsNextError("SDK_PROTOCOL_ERROR", "CLI frame exceeds 64 MiB")
    }
    pending += decoder.end()
    const code = await completion
    await diagnostics
    if (failure) throw failure
    if (code !== 0) throw new NewsNextError("CLI_EXIT", `NewsNext exited with code ${code}: ${stderr.trim()}`)
    if (!ended || pending.length) throw new NewsNextError("SDK_PROTOCOL_ERROR", "CLI stream ended without a complete terminal frame")
  } catch (error) {
    throw failure ?? error
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener("abort", abort)
    kill()
    await Promise.all([completion, diagnostics])
  }
}
