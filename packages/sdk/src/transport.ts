import type { CallOptions, ClientOptions } from "./types.js"
import process from "node:process"
import { NewsNextError, parseFrame, prepareRequest } from "./protocol.js"

const MAX_FRAME_LENGTH = 64 * 1024 * 1024

export async function* stream<T>(client: ClientOptions, request: object, options: CallOptions = {}): AsyncGenerator<T> {
  const signal = options.signal ?? client.signal
  signal?.throwIfAborted()
  const { payload: { timeoutMs }, serialized: input } = prepareRequest(request, options.timeoutMs ?? client.timeoutMs)
  const command = client.command ?? ["newsnext"]
  const child = Bun.spawn([...command, "__sdk"], {
    cwd: client.cwd,
    stdin: new TextEncoder().encode(input),
    stdout: "pipe",
    stderr: "pipe",
    detached: process.platform !== "win32",
    windowsHide: true,
  })
  let stderr = ""
  let failure: Error | undefined
  const completion = child.exited
  const diagnostics = (async () => {
    for await (const data of child.stderr.pipeThrough(new TextDecoderStream())) stderr = (stderr + data).slice(-8192)
  })().catch((error) => {
    failure ??= error
  })
  const kill = (): void => {
    try {
      // Kill descendants too, including those holding pipes after the CLI exits.
      if (process.platform !== "win32") process.kill(-child.pid, "SIGKILL")
      else child.kill("SIGKILL")
    } catch { /* The process group may already have exited. */ }
  }
  const abort = (): void => {
    failure = new NewsNextError("ABORTED", "NewsNext request was aborted")
    kill()
  }
  signal?.addEventListener("abort", abort, { once: true })
  if (signal?.aborted) abort()
  const timer = setTimeout(() => {
    failure = new NewsNextError("TIMEOUT", "Timed out waiting for NewsNext CLI output")
    kill()
  }, timeoutMs + 2000)
  timer.unref()
  let ended = false
  try {
    let pending = ""
    for await (const chunk of child.stdout.pipeThrough(new TextDecoderStream())) {
      timer.refresh()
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
          timer.refresh()
        }
      }
      if (pending.length > MAX_FRAME_LENGTH) throw new NewsNextError("SDK_PROTOCOL_ERROR", "CLI frame exceeds 64 MiB")
    }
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
