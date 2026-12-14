import "./check-runtime"
import { lstatSync, readFileSync, readdirSync, watch } from "node:fs"
import process from "node:process"

const parts = ["web", "assets", "manifest", "cli", "daemon"] as const
type Part = typeof parts[number]
const native = ["cli", "daemon"] as const

// Match the most specific inputs first. MyGo watches native shell sources.
const inputs: Record<string, readonly Part[]> = {
  "apps/web": ["web"],
  "apps/daemon": native,
  "apps/cli": ["cli"],
  "skills/newsnext-sdk": ["cli"],
  "packages/ui/src/assets/brand/icon.svg": ["web", "assets"],
  "packages/ui": ["web"],
  "packages/internal-contracts/src/environment.ts": ["web", ...native, "manifest"],
  "packages": ["web", ...native],
  "scripts/cli/build.ts": ["cli"],
  "scripts/cli/generate.ts": ["cli"],
  "scripts/daemon/build.ts": ["daemon"],
  "scripts/daemon/generate-contracts.ts": ["daemon"],
  "scripts/daemon/verify-feed-parity.ts": ["daemon"],
  "apps/desktop/internal/app/assets/tray.svg": ["assets"],
  "apps/desktop/scripts/build/app-icons.ts": ["assets"],
  "apps/desktop/scripts/build/prepare-resources.ts": parts,
  "apps/desktop/scripts/build/resource-publisher.ts": parts,
  "apps/desktop/scripts/build/build-context.ts": parts,
  "apps/desktop/scripts/build/artifacts.ts": parts,
  "apps/desktop/scripts/dev/publish.ts": parts,
  "scripts/build": parts,
  "scripts/check-runtime.ts": parts,
  "scripts/package.json": parts,
  "package.json": parts,
  "bun.lock": parts,
  "tsconfig.json": parts,
  "extension-identity.json": parts,
  "LICENSE": parts,
}
const paths = Object.keys(inputs)
const roots = paths.filter(path => !paths.some(parent => path.startsWith(`${parent}/`)))
const ignored = /(^|\/)(node_modules|dist(-hosted|-playground)?|test|testdata|\.[^/]+)(\/|$)|\.(test|spec)\.|_test\.go$|\.tsbuildinfo$/
const hashes = new Map<string, bigint>()
const pending = new Set<Part>(parts)
const dirty = new Set(roots)

const controller = new AbortController()
const { signal } = controller
for (const name of ["SIGINT", "SIGTERM"] as const) process.once(name, () => controller.abort())

async function run(...args: string[]) {
  if (signal.aborted) return false
  const child = Bun.spawn([process.execPath, "run", ...args], { signal, stdio: ["inherit", "inherit", "inherit"] })
  return await child.exited === 0
}

const desktop = (...args: string[]) => run("--cwd", "apps/desktop", ...args)
let timer: ReturnType<typeof setTimeout>
const watcher = watch(".", { recursive: true, signal }, (_, filename) => {
  const path = filename?.replaceAll("\\", "/")
  if (path && ignored.test(path)) return
  for (const root of roots) {
    if (!path || root.startsWith(`${path}/`)) dirty.add(root)
    else if (root === path || path.startsWith(`${root}/`)) dirty.add(path)
  }
  if (!dirty.size) return
  clearTimeout(timer)
  timer = setTimeout(refresh, 100)
})

function changed(path: string) {
  const input = paths.find(input => input === path || path.startsWith(`${input}/`))
  if (input) for (const part of inputs[input]!) pending.add(part)
}

// Read only changed files and moved trees. Compare contents across atomic saves.
function scan(path: string, previous: Set<string>) {
  if (ignored.test(path) || (path.endsWith(".md") && !path.startsWith("skills/"))) return
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (stat?.isDirectory()) {
    for (const name of readdirSync(path)) scan(`${path}/${name}`, previous)
  } else if (stat?.isFile()) {
    const hash = Bun.hash.xxHash64(readFileSync(path))
    previous.delete(path)
    if (hashes.get(path) !== hash) changed(path)
    hashes.set(path, hash)
  }
}

let running = false
let started = false
let serverPending = false

// Only remove successful publications. Edits during a build wait for the next pass.
async function refresh() {
  if (running || signal.aborted) return
  running = true
  try {
    for (const path of dirty) {
      const previous = new Set([...hashes.keys()].filter(name => name === path || name.startsWith(`${path}/`)))
      scan(path, previous)
      for (const name of previous) {
        hashes.delete(name)
        changed(name)
      }
    }
    dirty.clear()
    serverPending ||= native.some(part => pending.has(part))
    await Promise.all([...pending].map(async (part) => {
      if (part !== "manifest" && !await run(`build:${part}`)) return
      if (await desktop("dev:publish", part)) pending.delete(part)
    }))
    if (serverPending && !native.some(part => pending.has(part))) serverPending = !await desktop("dev:publish", "server")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
  } finally {
    running = false
    if (dirty.size) {
      clearTimeout(timer)
      timer = setTimeout(refresh, 100)
    }
  }
  if (started || dirty.size || pending.size || serverPending || signal.aborted) return
  started = true
  if (!await desktop("dev") && !signal.aborted) process.exitCode = 1
  watcher.close()
}

await refresh()
