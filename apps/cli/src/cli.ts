#!/usr/bin/env bun
import type { CommandArgs, CommandHandler, CommandHandlers } from "./commands.ts"
import { Buffer } from "node:buffer"
import { once } from "node:events"
import { join, resolve } from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import { bundledProduction, configFor, defaultConfigRoot } from "@newsnext/daemon/config"
import { errorInfo } from "@newsnext/daemon/errors"
import { endpointPath, rpcCall, scopedIpcName } from "@newsnext/daemon/ipc"
import { sdkStream } from "@newsnext/daemon/sdk"
import { ensureApp, stopDaemon } from "@newsnext/daemon/service"
import { runMain } from "citty"
import { createCLI } from "./commands.ts"

async function stdin(limit: number) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of process.stdin) {
    const data = Buffer.from(chunk)
    size += data.length
    if (size > limit) throw new Error("Input exceeds size limit")
    chunks.push(data)
  }
  return Buffer.concat(chunks).toString("utf8")
}
async function emit(value: unknown) {
  const text = `${JSON.stringify(value)}\n`
  if (Buffer.byteLength(text) > 64 * 1024 * 1024) throw new Error("SDK frame exceeds 64 MiB")
  if (!process.stdout.write(text)) await once(process.stdout, "drain")
}
function application(args: CommandArgs) {
  const entrypoint = fileURLToPath(import.meta.url)
  const production = args.production ?? bundledProduction(entrypoint)
  const suppliedRoot = args["config-dir"] ?? process.env.NEWSNEXT_CONFIG_DIR
  const defaultRoot = resolve(suppliedRoot ?? defaultConfigRoot(production))
  const database = resolve(args.db ?? join(defaultRoot, "newsnext.history.db"))
  const config = configFor(database, "", { root: suppliedRoot ?? (args.db ? undefined : defaultRoot), production })
  const name = args["ipc-name"] ?? scopedIpcName(database, config.root, production)
  const endpoint = config.endpoint = endpointPath(name)
  const seconds = Number(args.timeout ?? 60)
  const timeoutMs = Math.round(seconds * 1000)
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 600 || timeoutMs < 1) throw new Error("timeout must be between 0 and 600 seconds")
  const print = (value: unknown) => console.log(JSON.stringify(value, null, args.pretty ? 2 : undefined))
  let starting: Promise<unknown> | undefined
  const connect = () => starting ??= ensureApp(config, entrypoint).finally(() => {
    starting = undefined
  })
  const call = async (method: string, params: unknown = {}) => {
    try {
      return await rpcCall(endpoint, method, params, timeoutMs)
    } catch (error) {
      if (!["ENOENT", "ECONNREFUSED"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error
    }
    await connect()
    return rpcCall(endpoint, method, params, timeoutMs)
  }
  return { entrypoint, production, database, config, name, endpoint, timeoutMs, print, call }
}
function withApp(handler: (args: CommandArgs, app: ReturnType<typeof application>) => Promise<void>): CommandHandler {
  return args => handler(args, application(args))
}

const handlers: CommandHandlers = {
  "start": withApp(async (_args, { config, entrypoint, endpoint, timeoutMs, print }) => {
    const { ensureDesktop } = await import("@newsnext/daemon/desktop")
    if (!await ensureDesktop(config, entrypoint, "open")) throw new Error("NewsNext App is unavailable. Open or build the desktop App first.")
    print(await rpcCall(endpoint, "status", {}, timeoutMs))
  }),
  "restart": withApp(async (_args, { endpoint, timeoutMs, print }) => {
    const { requestDesktop } = await import("@newsnext/daemon/desktop")
    if (!await requestDesktop(endpoint, "restart", timeoutMs)) throw new Error("The desktop App is not running. Open NewsNext or use newsnext start.")
    print(await rpcCall(endpoint, "status", {}, timeoutMs))
  }),
  "stop": withApp(async (_args, { endpoint, timeoutMs, print }) => {
    await stopDaemon(endpoint, timeoutMs)
    print(null)
  }),
  "status": withApp(async (args, { config, endpoint, timeoutMs, print }) => {
    const status = await rpcCall(endpoint, "status", {}, timeoutMs) as { pid: number, webUrl: string, localSources: Record<string, unknown>, browsers: { browser: string, extensionVersion: string, id: string, connected: boolean }[], selectedBrowserId: string | null }
    if (args.pretty) {
      print(status)
      return
    }
    console.log(`NewsNext is running (PID ${status.pid}).`)
    console.log(`Web: ${status.webUrl}`)
    console.log(`Insight files: ${config.insights}`)
    console.log(`Source files: ${config.sources} (${Object.keys(status.localSources).length} local sources)`)
    console.log(`Browsers: ${status.browsers.filter(browser => browser.connected).length}`)
    for (const browser of status.browsers) console.log(`  ${browser.browser} ${browser.extensionVersion} (${browser.id.slice(0, 8)})${browser.id === status.selectedBrowserId ? " [selected]" : ""}${browser.connected ? "" : " [disconnected]"}`)
  }),
  "eval": withApp(async (args, { call, timeoutMs }) => {
    if (args.script === undefined && process.stdin.isTTY) throw new Error("Provide JavaScript as an argument or pipe a script to stdin")
    const script = args.script ?? await stdin(1024 * 1024)
    const result = await call("javascript.eval", { script, timeoutMs, pretty: args.pretty ?? false }) as { stdout: string, stderr: string }
    process.stdout.write(result.stdout)
    process.stderr.write(result.stderr)
  }),
  "insight.list": withApp(async (_args, { call, print }) => {
    print(await call("insights.list"))
  }),
  "insight.create": withApp(async (args, { call, print }) => {
    print(await call("insights.create", { insightId: args.id, preset: args.preset, force: args.force ?? false }))
  }),
  "insight.validate": withApp(async (args, { call, print }) => {
    const result = await call("insights.validate", { insightId: args.id }) as { valid: boolean }[]
    print(result)
    if (result.some(result => !result.valid)) process.exitCode = 1
  }),
  "install-native-host": withApp(async (args, { config, entrypoint, name, production, print }) => {
    const { installNative } = await import("./install.ts")
    if (args["current-dir"] && args._.length) throw new Error("--current-dir conflicts with browser selection")
    print(await installNative(config, entrypoint, name, { browsers: args._, directory: args["current-dir"] ? process.cwd() : undefined, family: args["current-dir"], production, hostName: args["host-name"] }))
  }),
  "doctor": withApp(async (args, { endpoint, timeoutMs, production, database, config, print }) => {
    const { browsers, registration, validateHostName } = await import("./install.ts")
    if (args["host-name"]) validateHostName(args["host-name"])
    let status: unknown, daemonError: string | undefined
    try {
      status = await rpcCall(endpoint, "status", {}, timeoutMs)
    } catch (error) {
      daemonError = String(error)
    }
    const hosts = []
    for (const browser of browsers) {
      try {
        hosts.push(await registration(browser, production, args["host-name"]))
      } catch (error) {
        hosts.push({ browser, supported: false, error: String(error) })
      }
    }
    print({ runtime: { name: "bun", version: Bun.version }, platform: process.platform, database, configDirectory: config.root, daemon: status ?? { connected: false, error: daemonError }, nativeHosts: hosts })
  }),
  "log": withApp(async (_args, { endpoint, timeoutMs }) => {
    const { RpcPeer } = await import("@newsnext/daemon/rpc")
    const controller = new AbortController()
    process.once("SIGINT", () => controller.abort())
    process.once("SIGTERM", () => controller.abort())
    const render = (entries: { timestamp: string, level: string, message: string }[]) => {
      for (const entry of entries) console.log(`${entry.timestamp} ${entry.level.toUpperCase()} ${entry.message}`)
    }
    while (!controller.signal.aborted) {
      let peer: InstanceType<typeof RpcPeer> | undefined
      try {
        peer = await RpcPeer.connect(endpoint)
        peer.on("notification", (method, params) => {
          if (method === "logsChanged") render(params.entries)
        })
        const snapshot = await peer.call("logsFollow", {}, { timeoutMs }) as { entries: Parameters<typeof render>[0] }
        render(snapshot.entries)
        await new Promise<void>((resolve) => {
          const abort = () => {
            peer?.destroy()
            finish()
          }
          function finish() {
            controller.signal.removeEventListener("abort", abort)
            resolve()
          }
          peer!.once("closed", finish)
          controller.signal.addEventListener("abort", abort, { once: true })
          if (controller.signal.aborted) abort()
        })
      } catch {} finally {
        peer?.destroy()
      }
      if (!controller.signal.aborted) await new Promise(resolve => setTimeout(resolve, 500))
    }
  }),
  "native-host": withApp(async (_args, { config, entrypoint }) => {
    const { nativeHost } = await import("./native.ts")
    await nativeHost(config, entrypoint)
  }),
  "__sdk": withApp(async (_args, { config, entrypoint, endpoint, timeoutMs }) => {
    try {
      await ensureApp(config, entrypoint)
      const request = JSON.parse(await stdin(8 * 1024 * 1024)) as Record<string, unknown>
      for await (const data of sdkStream({ timeoutMs, ...request }, { call: (method, params, options) => rpcCall(endpoint, method, params, options.timeoutMs, options.signal) })) await emit({ version: 1, type: "data", data })
      await emit({ version: 1, type: "end" })
    } catch (error) {
      await emit({ version: 1, type: "error", error: errorInfo(error) })
    }
  }),
}
await runMain(createCLI(handlers), { rawArgs: process.argv.length > 2 ? process.argv.slice(2) : ["--help"] })
