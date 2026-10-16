interface Command { usage: string, min: number, max: number, flags?: string[], details?: string }
const commands: Record<string, Command> = {
  "web": { usage: "web serve [--host IP] [--port PORT] [--create]", min: 2, max: 2, flags: ["host", "port"] },
  "start": { usage: "start [--create] [--readonly] [--wait-ready SECONDS]", min: 1, max: 1, flags: ["wait-ready"] },
  "daemon": { usage: "daemon [--create] [--readonly]", min: 1, max: 1, details: "Run the daemon in the foreground until interrupted." },
  "restart": { usage: "restart [--wait-ready SECONDS]", min: 1, max: 1, flags: ["wait-ready"] },
  "stop": { usage: "stop", min: 1, max: 1 },
  "status": { usage: "status [--pretty]", min: 1, max: 1 },
  "doctor": { usage: "doctor [--production] [--host-name NAME]", min: 1, max: 1, flags: ["host-name"] },
  "log": { usage: "log", min: 1, max: 1, details: "Follow logs continuously and reconnect after daemon restarts." },
  "eval": { usage: "eval [SCRIPT] [--timeout SECONDS]", min: 1, max: 2, details: "Quote the script as one argument, or pipe JavaScript to stdin." },
  "registry": { usage: "registry add NAME URL | registry list [NAME] | registry update [NAME] | registry remove NAME", min: 2, max: 4 },
  "registry add": { usage: "registry add NAME URL_OR_DIRECTORY [--ref BRANCH_OR_TAG]", min: 4, max: 4, flags: ["ref"], details: "Register a Git URL or local directory and enable all Providers in its required root sources/ directory." },
  "registry list": { usage: "registry list [NAME]", min: 2, max: 3, details: "List registries, or show one registry's available Source Providers." },
  "registry update": { usage: "registry update [NAME]", min: 2, max: 3, details: "Refresh registries and reconcile their Sources. Locally edited managed files are preserved by refusing the update." },
  "registry remove": { usage: "registry remove NAME", min: 3, max: 3, details: "Remove a registry and its Sources." },
  "action": { usage: "action list | action run NAME_OR_DIRECTORY --input JSON", min: 2, max: 3 },
  "action list": { usage: "action list", min: 2, max: 2, details: "List standalone and installed plugin Actions." },
  "action run": { usage: "action run NAME_OR_DIRECTORY --input JSON [--timeout SECONDS]", min: 3, max: 3, flags: ["input"], details: "Use an installed name (echo, codex.translateBatch) or an explicit path (./my-action)." },
  "insight": { usage: "insight list | insight create ID | insight validate [ID]", min: 2, max: 3 },
  "insight list": { usage: "insight list", min: 2, max: 2 },
  "insight create": { usage: "insight create ID [--preset live-card|data-only|word-cloud|custom] [--force]", min: 3, max: 3, flags: ["preset", "force"] },
  "insight validate": { usage: "insight validate [ID] [--run] [--param NAME=VALUE ...]", min: 2, max: 3, flags: ["run", "param"] },
  "history": { usage: "history QUERY_JSON", min: 2, max: 2, details: "Example: newsnext history '{\"type\":\"datasets\",\"limit\":10}'" },
  "search": { usage: "search QUERY_JSON", min: 2, max: 2, details: "Uses the daemon Workspace. Example: newsnext search '{\"keyword\":\"模型\",\"limit\":10}'" },
  "db": { usage: "db inspect | db snapshot --from PATH --db DESTINATION", min: 2, max: 2 },
  "db inspect": { usage: "db inspect", min: 2, max: 2 },
  "db snapshot": { usage: "db snapshot --from PATH --db DESTINATION", min: 2, max: 2, flags: ["from"] },
  "rpc": { usage: "rpc METHOD [PARAMS_JSON]", min: 2, max: 3 },
  "install-native-host": { usage: "install-native-host BROWSER... | install-native-host --current-dir [chromium-based|firefox-based]", min: 1, max: Infinity, flags: ["current-dir", "host-name"], details: "Supported browser names: chrome, chromium, edge, firefox, ego-lite, dia, arc, quark. Use --production for production extension authorizations." },
  "install-skill": { usage: "install-skill [ARGS ...]", min: 1, max: Infinity, details: "Pass arguments to the external skills installer (npx skills add)." },
  "native-host": { usage: "native-host", min: 1, max: Infinity },
  "__sdk": { usage: "__sdk", min: 1, max: 1 },
}
const specificFlags = new Set(["host", "port", "wait-ready", "input", "run", "param", "preset", "force", "current-dir", "host-name", "from", "ref"])
const commandGroups = ["action", "insight", "db", "registry"]
function resolveCommand(positionals: string[], help: boolean) {
  const name = positionals[0] ?? ""
  const key = commandGroups.includes(name) && positionals[1] ? `${name} ${positionals[1]}` : name
  const command = commands[key]
  if (!command) throw new Error(`Unknown command: ${key}`)
  if (!help && commandGroups.includes(key)) throw new Error(`Use newsnext ${command.usage}`)
  return command
}
export function commandHelp(positionals: string[]) {
  const command = resolveCommand(positionals, true)
  return `Usage: newsnext ${command.usage}\n${command.details ? `\n${command.details}\n` : ""}\nConnection options: --db PATH, --config-dir PATH, --ipc-name NAME, --production\nUse newsnext --help for all commands and common options.`
}
export function validateCommand(positionals: string[], values: Record<string, unknown>) {
  const command = resolveCommand(positionals, false)
  if (positionals.length < command.min || positionals.length > command.max) throw new Error(`Use newsnext ${command.usage}`)
  for (const flag of Object.keys(values)) {
    if (specificFlags.has(flag) && !command.flags?.includes(flag)) throw new Error(`--${flag} is not supported by ${positionals.slice(0, commandGroups.includes(positionals[0]!) ? 2 : 1).join(" ")}`)
  }
  if (values.readonly && values.create) throw new Error("--readonly cannot be combined with --create")
}
