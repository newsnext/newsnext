#!/usr/bin/env node
import { Buffer } from "node:buffer"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { homedir } from "node:os"
import { isAbsolute, join, resolve } from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import { commandHelp, validateCommand } from "./commands.ts"
import { configFor, DAEMON_VERSION } from "./config.ts"
import { endpointPath, rpcCall, scopedIpcName } from "./ipc.ts"
import { sdkStream } from "./sdk.ts"
import { DAEMON_BUSY_EXIT_CODE, ensureDaemon, stopDaemon } from "./service.ts"

const help = `NewsNext TypeScript daemon and command-line tools

  web serve [--host IP] [--port PORT]    Run the Web app and daemon
  start | daemon | restart | stop | status
  log                                  Follow daemon logs across restarts
  doctor                               Diagnose runtime, database and browser setup
  eval [SCRIPT]                        Evaluate JavaScript with the local SDK
  registry add NAME URL | list [NAME] | update [NAME] | remove NAME
  action list | run NAME_OR_DIRECTORY --input JSON
  insight list | create ID --preset PRESET | validate [ID] --run
  install-native-host [BROWSER ...]     Register the JS bridge explicitly
  install-skill [ARGS ...]              Install the shared public SDK skill
  history QUERY_JSON                   Query datasets/observations/get/compare
  search QUERY_JSON                    Search history within Boards/LiveCards
  db inspect | snapshot --from PATH     Inspect or copy existing databases
  rpc METHOD [PARAMS_JSON]              Call a daemon method

Options:
  --db PATH          Database (default ~/.config/newsnext-app.dev/newsnext.history.db)
  --config-dir PATH  Sources, Insights, plugins, Actions and logs root
  --ipc-name NAME    Isolated IPC name (default app.newsnext.daemon.app.UID)
  --wait-ready SECONDS  Startup readiness deadline (maximum 600)
  --production       Use production configuration and extension authorizations
  --create           Initialize an empty database
  --readonly         Open databases read-only; disable automatic collection
  --pretty           Pretty JSON output
  --timeout SECONDS  Request timeout (default 60, maximum 600)

Actions include standalone and plugin commands. Use ./DIRECTORY for a relative
Action directory. Search uses the daemon Workspace.
`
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
async function main() {
  const argv = process.argv.slice(2)
  if (argv[0] === "install-skill" && argv.includes("--help")) {
    console.log(commandHelp(["install-skill"]))
    return
  }
  if (argv[0] === "install-skill") {
    const child = spawn("npx", ["--yes", "skills", "add", "https://github.com/newsnext/newsnext", ...argv.slice(1)], { stdio: "inherit", windowsHide: true })
    await new Promise<void>((resolve, reject) => {
      child.once("error", reject)
      child.once("close", code => code === 0 ? resolve() : reject(new Error(`Skill installer exited (${code})`)))
    })
    return
  }
  const currentDirIndex = argv.indexOf("--current-dir")
  if (currentDirIndex >= 0 && (!argv[currentDirIndex + 1] || argv[currentDirIndex + 1]!.startsWith("--"))) argv.splice(currentDirIndex + 1, 0, "chromium-based")
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    "host": { type: "string" },
    "port": { type: "string" },
    "db": { type: "string" },
    "config-dir": { type: "string" },
    "ipc-name": { type: "string" },
    "create": { type: "boolean" },
    "readonly": { type: "boolean" },
    "pretty": { type: "boolean" },
    "timeout": { type: "string" },
    "from": { type: "string" },
    "help": { type: "boolean", short: "h" },
    "version": { type: "boolean", short: "V" },
    "input": { type: "string" },
    "run": { type: "boolean" },
    "param": { type: "string", multiple: true },
    "preset": { type: "string" },
    "force": { type: "boolean" },
    "current-dir": { type: "string" },
    "production": { type: "boolean" },
    "host-name": { type: "string" },
    "wait-ready": { type: "string" },
    "ref": { type: "string" },
  } })
  const command = positionals[0] ?? "help"
  if (values.version) {
    console.log(DAEMON_VERSION)
    return
  }
  if (values.help || command === "help") {
    console.log(command === "help" ? help : commandHelp(positionals))
    return
  }
  validateCommand(positionals, values)
  const suppliedRoot = values["config-dir"] ?? process.env.NEWSNEXT_CONFIG_DIR
  const defaultRoot = resolve(suppliedRoot ?? join(homedir(), ".config", values.production ? "newsnext-app" : "newsnext-app.dev"))
  const database = resolve(values.db ?? join(defaultRoot, "newsnext.history.db"))
  const config = configFor(database, "", { root: suppliedRoot ?? (values.db ? undefined : defaultRoot), production: values.production, create: values.create ?? (command === "registry" && !values.readonly), readonly: values.readonly })
  const name = values["ipc-name"] ?? process.env.NEWSNEXT_JS_IPC_NAME ?? scopedIpcName(database, config.root, values.production)
  const endpoint = endpointPath(name)
  config.endpoint = endpoint
  const seconds = Number(values.timeout ?? 60)
  const timeoutMs = Math.round(seconds * 1000)
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 600 || timeoutMs < 1) throw new Error("timeout must be between 0 and 600 seconds")
  const readySeconds = values["wait-ready"] === undefined ? undefined : Number(values["wait-ready"])
  if (readySeconds !== undefined && (!Number.isSafeInteger(readySeconds) || readySeconds <= 0 || readySeconds > 600)) throw new Error("wait-ready must be an integer between 1 and 600 seconds")
  const print = (value: unknown) => console.log(JSON.stringify(value, null, values.pretty ? 2 : undefined))
  const entrypoint = fileURLToPath(import.meta.url)
  let starting: Promise<unknown> | undefined
  const connect = () => starting ??= ensureDaemon(config, entrypoint, name).finally(() => {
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
  if (command === "daemon" || command === "web") {
    if (command === "web" && positionals[1] !== "serve") throw new Error("Use web serve")
    if (values.host) process.env.NEWSNEXT_WEB_HOST = values.host
    if (values.port) process.env.NEWSNEXT_WEB_PORT = values.port
    const { startDaemon } = await import("./daemon.ts")
    const daemon = await startDaemon({ database, endpoint, root: config.root, production: config.production, create: config.create, readonly: config.readonly })
    console.error(`NewsNext daemon ready (pid ${process.pid})\nWeb: ${daemon.web.url}\nAccess token: ${daemon.web.requireToken ? join(config.root, "web-access-token") : "disabled"}\nLAN: use --host 0.0.0.0 and open http://<host-ip>:${daemon.web.port}`)
    process.once("SIGINT", () => {
      void daemon.close()
    })
    process.once("SIGTERM", () => {
      void daemon.close()
    })
    await daemon.closed
    return
  }
  if (command === "native-host") {
    const { nativeHost } = await import("./native.ts")
    await nativeHost(config, entrypoint, name)
    return
  }
  if (command === "start" || command === "restart") {
    if (command === "restart") await stopDaemon(endpoint, timeoutMs)
    print(await ensureDaemon(config, entrypoint, name, readySeconds === undefined ? undefined : readySeconds * 1000))
    return
  }
  if (command === "stop") {
    await stopDaemon(endpoint, timeoutMs)
    print(null)
    return
  }
  if (command === "status") {
    const status = await call("status") as { pid: number, webUrl: string, localSources: Record<string, unknown>, workers: { browser: string, extensionVersion: string, id: string }[] }
    if (values.pretty) {
      print(status)
    } else {
      console.log(`NewsNext is running (PID ${status.pid}, TypeScript).`)
      console.log(`Web: ${status.webUrl}`)
      console.log(`Insight files: ${config.insights}`)
      console.log(`Source files: ${config.sources} (${Object.keys(status.localSources).length} local providers)`)
      console.log(`Workers: ${status.workers.length}`)
      for (const worker of status.workers) console.log(`  ${worker.browser} ${worker.extensionVersion} (${worker.id.slice(0, 8)})`)
    }
    return
  }
  if (command === "eval") {
    if (!positionals[1] && process.stdin.isTTY) throw new Error("Provide JavaScript as an argument or pipe a script to stdin")
    const script = positionals[1] ?? await stdin(1024 * 1024)
    const result = await call("javascript.eval", { script, timeoutMs, pretty: values.pretty ?? false }) as { stdout: string, stderr: string }
    process.stdout.write(result.stdout)
    process.stderr.write(result.stderr)
    return
  }
  if (command === "registry") {
    const operation = positionals[1]!
    const supplied = positionals[3]
    const url = supplied && !/^(?:https?:\/\/|ssh:\/\/|file:\/\/|git@)/.test(supplied) ? resolve(supplied) : supplied
    print(await call("registry.manage", { operation, ...(positionals[2] ? { name: positionals[2] } : {}), ...(url ? { url } : {}), ...(values.ref ? { ref: values.ref } : {}) }))
    return
  }
  if (command === "history" || command === "search") {
    print(await call(command === "history" ? "history.query" : "history.search", JSON.parse(positionals[1] ?? "{}")))
    return
  }
  if (command === "action") {
    if (positionals[1] === "list") {
      const groups = await Promise.all([call("localActions.list"), call("plugins.actions")]) as { name: string }[][]
      print(groups.flat().sort((a, b) => a.name.localeCompare(b.name)))
      return
    }
    if (positionals[1] !== "run" || !positionals[2] || !values.input) throw new Error("Use action run DIRECTORY --input JSON")
    if (Buffer.byteLength(values.input) > 1024 * 1024) throw new Error("Action input exceeds 1 MiB")
    const target = positionals[2]
    const input = JSON.parse(values.input)
    if (isAbsolute(target) || target.startsWith(".") || /[\\/]/.test(target)) print(await call("actions.runDirectory", { directory: resolve(target), input, timeoutMs }))
    else print(await call(target.includes(".") ? "plugins.execute" : "localActions.execute", { name: target, input, timeoutMs }))
    return
  }
  if (command === "insight") {
    if (positionals[1] === "list") {
      print(await call("insights.list"))
      return
    }
    if (positionals[1] === "create") {
      if (!positionals[2]) throw new Error("Insight ID is required")
      print(await call("insights.create", { insightId: positionals[2], preset: values.preset ?? "live-card", force: values.force ?? false }))
      return
    }
    if (positionals[1] !== "validate") throw new Error("Use insight list/create/validate")
    const params: Record<string, unknown> = Object.create(null)
    for (const parameter of values.param ?? []) {
      const index = parameter.indexOf("=")
      if (index <= 0) throw new Error("Parameter must be key=value")
      const text = parameter.slice(index + 1)
      try {
        params[parameter.slice(0, index)] = JSON.parse(text)
      } catch {
        params[parameter.slice(0, index)] = text
      }
    }
    const result = await call("insights.validate", { insightId: positionals[2], run: values.run ?? false, params }) as { valid: boolean }[]
    print(result)
    if (result.some(result => !result.valid)) process.exitCode = 1
    return
  }
  if (command === "install-native-host") {
    const { installNative } = await import("./install.ts")
    if (values["current-dir"] && positionals.length > 1) throw new Error("--current-dir conflicts with browser selection")
    if (values["current-dir"] && !["chromium-based", "firefox-based"].includes(values["current-dir"])) throw new Error("Invalid browser family")
    print(await installNative(config, entrypoint, name, { browsers: positionals.slice(1), directory: values["current-dir"] ? process.cwd() : undefined, family: values["current-dir"], production: values.production, hostName: values["host-name"] }))
    return
  }
  if (command === "doctor") {
    const { browsers, registration, validateHostName } = await import("./install.ts")
    if (values["host-name"]) validateHostName(values["host-name"])
    let status: unknown, daemonError: string | undefined
    try {
      status = await rpcCall(endpoint, "status", {}, timeoutMs)
    } catch (error) {
      daemonError = String(error)
    }
    const hosts = []
    for (const browser of browsers) {
      try {
        hosts.push(await registration(browser, values.production, values["host-name"]))
      } catch (error) {
        hosts.push({ browser, supported: false, error: String(error) })
      }
    }
    print({ runtime: { name: process.versions.bun ? "bun" : "node", version: process.versions.bun ?? process.version }, platform: process.platform, database, configDirectory: config.root, daemon: status ?? { connected: false, error: daemonError }, nativeHosts: hosts })
    return
  }
  if (command === "log") {
    const { RpcPeer } = await import("./rpc.ts")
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
    return
  }
  if (command === "rpc") {
    if (!positionals[1]) throw new Error("RPC method is required")
    print(await call(positionals[1], JSON.parse(positionals[2] ?? "{}")))
    return
  }
  if (command === "db" && positionals[1] === "snapshot") {
    const { snapshotDatabase } = await import("./snapshot.ts")
    if (!values.from) throw new Error("--from is required")
    print(await snapshotDatabase(resolve(values.from), database))
    return
  }
  if (command === "db" && positionals[1] === "inspect") {
    const { Database } = await import("./database/index.ts")
    const db = await Database.open(database, { readonly: true })
    try {
      print(await db.inspect())
    } finally {
      await db.close()
    }
    return
  }
  if (command === "__sdk") {
    try {
      await ensureDaemon(config, entrypoint, name)
      const request = JSON.parse(await stdin(8 * 1024 * 1024)) as Record<string, unknown>
      for await (const data of sdkStream({ timeoutMs, ...request }, { call: (method, params, options) => rpcCall(endpoint, method, params, options.timeoutMs, options.signal) })) await emit({ version: 1, type: "data", data })
      await emit({ version: 1, type: "end" })
    } catch (error) {
      const failure = error as Error & { code?: string }
      await emit({ version: 1, type: "error", error: { code: failure.code ?? "SDK_REQUEST_FAILED", message: failure.message } })
    }
    return
  }
  throw new Error(`Unknown command: ${positionals.join(" ")}`)
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = (error as NodeJS.ErrnoException).code === "ELOCKED" ? DAEMON_BUSY_EXIT_CODE : 1
})
