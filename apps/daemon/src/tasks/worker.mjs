import { Buffer } from "node:buffer"
import { createHash, randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { parentPort } from "node:worker_threads"
import { isSourceAnnotation } from "@newsnext/sdk/models"
import { fileHash } from "../files.ts"
import { sdkStream } from "../sdk.ts"
import { loadModuleText, registerSourceModules } from "./source-modules.mjs"

const pending = new Map()
/** @param {import('./messages.ts').WorkerMessage} message */
function send(message) {
  parentPort.postMessage(message)
}
let analyticsRegistered = false
let insightDependencies
let task
let sourceSession
let sourceDependencies
const MAX_OUTPUT = 16 * 1024 * 1024
const hashSource = source => createHash("sha256").update(source).digest("hex")
function trackInsightModules() {
  if (insightDependencies) return
  insightDependencies = new Map()
  const track = (url, source) => {
    if (url.startsWith("file:")) {
      const path = fileURLToPath(url)
      insightDependencies.set(path, hashSource(source ?? readFileSync(path)))
      // Package metadata can change dependency resolution without editing the entry.
      for (let parent = dirname(path); ; parent = dirname(parent)) {
        const manifest = join(parent, "package.json")
        if (insightDependencies.has(manifest)) break
        try {
          insightDependencies.set(manifest, hashSource(readFileSync(manifest)))
        } catch (error) {
          if (error.code !== "ENOENT") throw error
          insightDependencies.set(manifest, null)
        }
        if (dirname(parent) === parent) break
      }
    }
  }
  const { plugin } = globalThis.Bun
  plugin({
    name: "newsnext-insight-dependencies",
    setup(build) {
      build.onLoad({ filter: /\.(?:[cm]?[jt]sx?|json)$/ }, ({ path }) => {
        const loaded = loadModuleText(path)
        track(pathToFileURL(path).href, loaded.contents)
        return loaded
      })
    },
  })
}
function hostCall(method, params, options = {}) {
  const id = randomUUID()
  const owner = task
  options.signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const abort = () => finish(new Error("NewsNext request was aborted"))
    const timer = setTimeout(() => finish(new Error("NewsNext call timed out")), options.timeoutMs ?? owner.input.timeoutMs)
    function finish(error, value) {
      if (!pending.delete(id)) return
      clearTimeout(timer)
      options.signal?.removeEventListener("abort", abort)
      if (error) reject(error)
      else resolve(value)
    }
    pending.set(id, { resolve: value => finish(undefined, value), reject: error => finish(error) })
    options.signal?.addEventListener("abort", abort, { once: true })
    try {
      send({ type: "call", taskId: owner.id, callId: id, method, params })
    } catch (error) {
      finish(error)
    }
  })
}
function sdkTransport(call) {
  return (request, options = {}) => sdkStream({ ...request, version: 1, timeoutMs: options.timeoutMs ?? task.input.timeoutMs }, { call, signal: options.signal })
}

const format = value => typeof value === "string" ? value : JSON.stringify(value) ?? String(value)
for (const name of ["log", "info", "debug", "warn", "error"]) {
  console[name] = (...args) => {
    if (!task) return
    const line = `${args.map(format).join(" ")}\n`
    const bytes = Buffer.byteLength(line)
    const limit = task.input.kind === "eval" ? MAX_OUTPUT : 64 * 1024
    if (task.outputBytes + bytes > limit) {
      task.exceeded = true
      return
    }
    task.outputBytes += bytes;
    (name === "warn" || name === "error" ? task.stderr : task.stdout).push(line)
  }
}
async function execute(input) {
  const signal = AbortSignal.timeout(input.timeoutMs)
  if (input.kind === "catalog" || input.kind === "source") {
    sourceDependencies ??= await registerSourceModules(input.sourceRuntime)
  }
  if (input.kind === "catalog") {
    const module = await import(pathToFileURL(input.entry))
    const { serializeLocalProvider } = await import(pathToFileURL(input.sourceRuntime))
    const { provider } = serializeLocalProvider(module.default)
    return { provider, dependencies: [...sourceDependencies] }
  }
  if (input.kind === "source") {
    const verifyRevision = async () => {
      for (const [path, hash] of Object.entries(input.hashes)) {
        if (await fileHash(path) !== hash) throw new Error("Local Source definition changed; reload the catalog")
      }
    }
    await verifyRevision()
    const { serializeLocalProvider, createSourceFetch, decodeSourceResponse, encodeSourceResponse } = await import(pathToFileURL(input.sourceRuntime))
    const module = await import(pathToFileURL(input.entry))
    await verifyRevision()
    const { functions } = serializeLocalProvider(module.default)
    const call = operation => hostCall("localSources.context", { executionId: input.executionId, operation }, { signal })
    const fetch = createSourceFetch(signal).extend({ fetch: async (request, init) => {
      const effective = new Request(request, init)
      const body = ["GET", "HEAD"].includes(effective.method) ? undefined : Buffer.from(await effective.arrayBuffer()).toString("base64")
      return decodeSourceResponse(await call({ type: "fetch", url: effective.url, method: effective.method, headers: [...effective.headers], body, credentials: effective.credentials, redirect: effective.redirect }))
    } })
    const secrets = input.secrets ?? {}
    const context = { fetch, signal, secrets, updateSecrets: async (updates) => {
      await call({ type: "updateSecrets", secrets: updates })
      Object.assign(secrets, updates)
    } }
    sourceSession = async (invocation) => {
      signal.throwIfAborted()
      const callback = functions.get(invocation.functionId)
      if (!callback || callback.kind !== invocation.type || (callback.source && callback.source !== input.sourceKey)) {
        throw new Error("Source function does not belong to this execution")
      }
      switch (invocation.type) {
        case "load": return callback.invoke(input.params, context)
        case "request": return encodeSourceResponse(await callback.invoke({ url: invocation.url, fetch, signal }))
        case "annotation": return Promise.all(invocation.items.map(async (item) => {
          try {
            const text = await callback.invoke(item, context)
            if (text !== undefined && !isSourceAnnotation(text)) throw new TypeError("Source annotation must return text, text parts, or undefined")
            return text ?? ""
          } catch (error) {
            console.error("Source annotation formatter failed", error)
            return ""
          }
        }))
        default: throw new Error("Unsupported Source function")
      }
    }
    try {
      // The daemon owns the pipeline; this task keeps module state alive for callbacks.
      return await call({ type: "execute" })
    } finally {
      sourceSession = undefined
    }
  }

  const { createClientWithTransport, analytics } = await import(pathToFileURL(input.sdkModule))
  if (!analyticsRegistered) {
    globalThis.Bun.plugin({
      name: "newsnext-producer-analytics",
      setup(build) {
        build.module("@newsnext/sdk/analytics", () => ({ exports: analytics, loader: "object" }))
      },
    })
    analyticsRegistered = true
  }
  const client = createClientWithTransport(sdkTransport(hostCall), { signal })
  if (input.kind === "eval") {
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor
    const result = await new AsyncFunction("client", `'use strict'\n${input.script}\n//# sourceURL=newsnext-eval.js`)(client)
    if (result !== undefined) {
      const json = JSON.stringify(result, null, input.pretty ? 2 : undefined)
      if (json === undefined) throw new Error("Eval result must be JSON-serializable")
      console.log(json)
    }
    return null
  }
  if (input.kind === "insight") trackInsightModules()
  const module = await import(pathToFileURL(input.entry))
  if (typeof module.default !== "function") throw new Error("Entry must default-export an async function")
  if (input.kind === "insight") {
    const output = await module.default({ ...input.context, client, signal })
    return { output, dependencies: Object.fromEntries(insightDependencies) }
  }
  return module.default(input.input, { client, signal })
}
parentPort.on("message", /** @param {import('./messages.ts').HostMessage} message */ async (message) => {
  if (message.type === "reply") {
    const waiter = pending.get(message.callId)
    if (!waiter) return
    if (message.error) waiter.reject(Object.assign(new Error(message.error.message), message.error))
    else waiter.resolve(message.result)
    return
  }
  if (message.type === "source-call") {
    if (!task || task.id !== message.taskId || !sourceSession) return
    const owner = task
    let result
    try {
      result = { result: await sourceSession(message.call) }
      if (Buffer.byteLength(JSON.stringify(result) ?? "") > MAX_OUTPUT) throw new Error("Source function result exceeds 16 MiB")
    } catch (error) {
      result = { error: { name: error?.name ?? "Error", message: error instanceof Error ? error.message : String(error), code: error?.code, loginUrl: error?.loginUrl } }
    }
    if (task === owner) send({ type: "source-reply", taskId: owner.id, callId: message.callId, result })
    return
  }
  if (message.type !== "task") return
  task = { id: message.id, input: message.input, stdout: [], stderr: [], outputBytes: 0, exceeded: false }
  try {
    if (message.input.kind === "insight" && insightDependencies) {
      for (const [path, hash] of insightDependencies) {
        if (await fileHash(path) !== hash) {
          send({ type: "reload", id: message.id })
          return
        }
      }
    }
    const result = await execute(message.input)
    if (task.exceeded && message.input.kind === "eval") throw new Error("JavaScript output exceeds 16 MiB")
    const output = message.input.kind === "eval" ? { stdout: task.stdout.join(""), stderr: task.stderr.join("") } : result
    if (Buffer.byteLength(JSON.stringify(output) ?? "") > MAX_OUTPUT) throw new Error("JavaScript result exceeds 16 MiB")
    send({ type: "done", id: message.id, result: output })
  } catch (error) {
    send({ type: "done", id: message.id, error: { name: error?.name ?? "Error", message: `${error instanceof Error ? error.message : String(error)}${task.stderr.length ? `\n${task.stderr.join("")}` : ""}`, code: error?.code ?? "JAVASCRIPT_FAILED", ...(typeof error?.loginUrl === "string" ? { loginUrl: error.loginUrl } : {}) } })
  } finally {
    task = undefined
  }
})
