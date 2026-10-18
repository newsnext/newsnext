import type { ArgsDef, CommandDef } from "citty"
import { parseArgs } from "node:util"
import { DAEMON_VERSION } from "@newsnext/daemon/config"
import { defineCommand } from "citty"

const connection = {
  "config-dir": { type: "string", description: "Connect to an App configuration directory", valueHint: "PATH" },
  "production": { type: "boolean", description: "Use production configuration (automatic in release Apps)" },
  "db": { type: "string", description: "Override the App database identity for debugging", valueHint: "PATH" },
  "ipc-name": { type: "string", description: "Override the App IPC name for debugging", valueHint: "NAME" },
} as const satisfies ArgsDef
const request = {
  pretty: { type: "boolean", description: "Format JSON output; status returns its full JSON report" },
  timeout: { type: "string", description: "Request timeout in seconds (default 60, maximum 600)", valueHint: "SECONDS" },
} as const satisfies ArgsDef

export interface CommandArgs {
  "config-dir"?: string
  "production"?: boolean
  "db"?: string
  "ipc-name"?: string
  "pretty"?: boolean
  "timeout"?: string
  "script"?: string
  "id"?: string
  "preset"?: string
  "force"?: boolean
  "host-name"?: string
  "current-dir"?: string
  "_": string[]
}
export type CommandHandler = (args: CommandArgs) => Promise<void> | void
export type CommandName = "start" | "restart" | "stop" | "status" | "doctor" | "log" | "eval" | "insight.list" | "insight.create" | "insight.validate" | "install-native-host" | "native-host" | "__sdk"
export type CommandHandlers = Record<CommandName, CommandHandler>

function strictOptions(args: ArgsDef) {
  return Object.fromEntries(Object.entries(args).filter(([, arg]) => arg.type !== "positional").map(([key, arg]) => [key, {
    type: arg.type === "boolean" ? "boolean" as const : "string" as const,
  }]))
}

// Citty consumes options before a subcommand without forwarding them to its parser.
function validatePrefix(rawArgs: string[]) {
  const options = strictOptions({ ...connection, ...request })
  const { tokens } = parseArgs({ args: rawArgs, options, allowPositionals: true, strict: false, tokens: true })
  const command = tokens.find(token => token.kind === "positional")
  parseArgs({ args: rawArgs.slice(0, command?.index ?? rawArgs.length), options })
}

/** Citty owns commands and help; validate flags strictly before invoking handlers. */
export function createCLI(handlers: CommandHandlers): CommandDef {
  let inherited: Record<string, unknown> = {}
  function command(name: CommandName, description: string, flags: ArgsDef = request, variadic = false) {
    const args: ArgsDef = { ...connection, ...flags }
    const positionalCount = Object.values(args).filter(arg => arg.type === "positional").length
    const options = strictOptions(args)
    return defineCommand({
      meta: { name: name.split(".").at(-1), description, hidden: name === "__sdk" || name === "native-host" },
      args,
      run(context) {
        const { values, positionals } = parseArgs({ args: context.rawArgs, options, allowPositionals: true })
        for (const key of Object.keys(inherited)) {
          if (!(key in args)) throw new Error(`--${key} is not supported by ${name.replaceAll(".", " ")}`)
        }
        if (!variadic && positionals.length > positionalCount) throw new Error(`Unexpected argument: ${positionals[positionalCount]}`)
        const input = { ...context.args, ...inherited, ...values } as CommandArgs
        return handlers[name](input)
      },
    })
  }
  return defineCommand<ArgsDef>({
    meta: { name: "newsnext", version: DAEMON_VERSION, description: "NewsNext App command-line tools" },
    args: { ...connection, ...request },
    setup({ args, rawArgs }) {
      validatePrefix(rawArgs)
      inherited = Object.fromEntries([...Object.keys(connection), ...Object.keys(request)].filter(key => args[key] !== undefined).map(key => [key, args[key]]))
    },
    subCommands: {
      "start": command("start", "Open the App, resuming it after an explicit stop or quit"),
      "restart": command("restart", "Restart the running App's daemon"),
      "stop": command("stop", "Stop the App's daemon; use start to resume"),
      "status": command("status", "Read App status without starting it"),
      "doctor": command("doctor", "Diagnose the App connection and browser registration", {
        ...request,
        "host-name": { type: "string", description: "Override the Native Messaging host name" },
      }),
      "log": command("log", "Follow daemon logs across restarts", { timeout: request.timeout }),
      "eval": command("eval", "Run JavaScript with the App's SDK client", {
        ...request,
        script: { type: "positional", required: false, description: "JavaScript function body, or pipe it to stdin" },
      }),
      "insight": defineCommand({
        meta: { name: "newsnext insight", description: "List, scaffold or validate Insights" },
        args: { ...connection, ...request },
        setup: ({ rawArgs }) => validatePrefix(rawArgs),
        subCommands: {
          list: command("insight.list", "List installed Insights"),
          create: command("insight.create", "Scaffold an Insight directory", {
            ...request,
            id: { type: "positional", description: "Insight ID" },
            preset: { type: "enum", options: ["live-card", "data-only", "word-cloud", "custom"], default: "live-card", description: "Insight preset" },
            force: { type: "boolean", description: "Replace existing scaffold files" },
          }),
          validate: command("insight.validate", "Validate Insight manifests", {
            ...request,
            id: { type: "positional", required: false, description: "Insight ID, or all Insights if omitted" },
          }),
        },
      }),
      "install-native-host": command("install-native-host", "Register the App's browser bridge", {
        "pretty": request.pretty,
        "browser": { type: "positional", required: false, description: "Browser names (chrome, chromium, edge, firefox, ego-lite, dia, arc, quark)" },
        "current-dir": { type: "enum", options: ["chromium-based", "firefox-based"], description: "Write a manifest in the current directory; chromium-based or firefox-based" },
        "host-name": { type: "string", description: "Override the Native Messaging host name" },
      }, true),
      "native-host": command("native-host", "Internal Native Messaging bridge", {}, true),
      "__sdk": command("__sdk", "Internal SDK transport", { timeout: request.timeout }),
    },
  })
}
