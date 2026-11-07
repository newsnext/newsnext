import { watch } from "node:fs"
import { resolve } from "node:path"
import process from "node:process"
import { desktopInputChange } from "./watched-inputs.ts"

const root = resolve(import.meta.dirname, "../..")
const env = { ...process.env, NEWSNEXT_DESKTOP_PRODUCTION: "0", NEWSNEXT_DEV_WEB_URL: "http://127.0.0.1:3012" }
async function prepare(options: { runtimeOnly?: boolean, clean?: boolean } = {}): Promise<void> {
  const child = Bun.spawn([process.execPath, "scripts/build/prepare-resources.ts", ...(options.runtimeOnly ? ["--runtime-only"] : []), ...(options.clean ? ["--clean"] : [])], { cwd: root, env, stdout: "inherit", stderr: "inherit" })
  if (await child.exited !== 0) throw new Error("Desktop runtime preparation failed")
}
await prepare({ clean: true })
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
      await prepare({ runtimeOnly })
    }
  } catch (error) {
    console.error(error)
  } finally {
    building = false
  }
}
const roots = ["src/native", "src/reader", "scripts", "src/internal/protocol", "src/assets/tray.svg", "../../packages/ui/src/assets/brand", "../daemon", "../cli", ...["application", "date-parser", "internal-contracts", "sdk", "shared", "source-engine"].map(name => `../../packages/${name}/src`)]
const watchers = roots.map(path => watch(resolve(root, path), { recursive: true }, (_event, filename) => {
  const change = desktopInputChange(path, String(filename ?? ""))
  if (!change) return
  fullRebuild ||= change === "full"
  clearTimeout(timer)
  timer = setTimeout(() => void rebuild(), 200)
}))
const child = Bun.spawn(["mygo", "dev", "-skip-dev-command"], { cwd: root, env, stdin: "inherit", stdout: "inherit", stderr: "inherit" })
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => child.kill(signal))
const code = await child.exited
for (const watcher of watchers) watcher.close()
process.exit(code)
