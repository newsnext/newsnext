import { watch } from "node:fs"
import { resolve } from "node:path"
import process from "node:process"

const root = resolve(import.meta.dirname, "..")
const env = { ...process.env, NEWSNEXT_DESKTOP_PRODUCTION: "0", NEWSNEXT_DEV_WEB_URL: "http://127.0.0.1:3012" }
async function prepare(runtimeOnly = false): Promise<void> {
  const child = Bun.spawn([process.execPath, "scripts/pre-build.ts", ...(runtimeOnly ? ["--runtime-only"] : [])], { cwd: root, env, stdout: "inherit", stderr: "inherit" })
  if (await child.exited !== 0) throw new Error("Desktop runtime preparation failed")
}
await prepare()
let timer: ReturnType<typeof setTimeout> | undefined
let building = false
let dirty = false
let fullRebuild = false
async function rebuild(): Promise<void> {
  dirty = true
  if (building) return
  building = true
  try {
    while (dirty) {
      dirty = false
      const runtimeOnly = !fullRebuild
      fullRebuild = false
      await prepare(runtimeOnly)
    }
  } catch (error) {
    console.error(error)
  } finally {
    building = false
  }
}
const roots = ["src/bun", "src/native", "src/reader", "scripts", "src/internal/protocol", "src/assets/tray.svg", "../../packages/ui/src/assets/brand", "../daemon/src", "../daemon/assets", "../cli", ...["application", "date-parser", "internal-contracts", "sdk", "shared", "source-engine"].map(name => `../../packages/${name}/src`)]
const watchers = roots.map(path => watch(resolve(root, path), { recursive: true }, (_event, filename) => {
  if (path === "../cli" && /(?:^|[\\/])(?:dist|node_modules|\.git)(?:[\\/]|$)/.test(String(filename))) return
  fullRebuild ||= path === "scripts" || path === "src/assets/tray.svg" || path.includes("assets/brand") || String(filename).endsWith("script-runner.ts") || String(filename).endsWith(".mm")
  clearTimeout(timer)
  timer = setTimeout(() => void rebuild(), 200)
}))
const child = Bun.spawn(["mygo", "dev", "-skip-dev-command"], { cwd: root, env, stdin: "inherit", stdout: "inherit", stderr: "inherit" })
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => child.kill(signal))
const code = await child.exited
for (const watcher of watchers) watcher.close()
process.exit(code)
