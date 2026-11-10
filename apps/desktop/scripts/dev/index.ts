import { resolve } from "node:path"
import process from "node:process"
import { createRebuildQueue } from "./rebuild-queue.ts"
import { desktopInputRoots, watchDesktopInput } from "./watched-inputs.ts"

if (process.platform === "darwin") {
  await import("./macos.ts")
  process.exit()
}

const root = resolve(import.meta.dirname, "../..")
const env = { ...process.env, NEWSNEXT_DESKTOP_PRODUCTION: "0", NEWSNEXT_DEV_WEB_URL: "http://127.0.0.1:3012" }
async function prepare(options: { runtimeOnly?: boolean, clean?: boolean } = {}): Promise<void> {
  const child = Bun.spawn([process.execPath, "scripts/build/prepare-resources.ts", ...(options.runtimeOnly ? ["--runtime-only"] : []), ...(options.clean ? ["--clean"] : [])], { cwd: root, env, stdout: "inherit", stderr: "inherit" })
  if (await child.exited !== 0) throw new Error("Desktop runtime preparation failed")
}
await prepare({ clean: true })
const rebuilds = createRebuildQueue(change => prepare({ runtimeOnly: change === "runtime" }), console.error)
const watchers = desktopInputRoots.map(path => watchDesktopInput(root, path, rebuilds.schedule))
const child = Bun.spawn(["mygo", "dev", "-skip-dev-command"], { cwd: root, env, stdin: "inherit", stdout: "inherit", stderr: "inherit" })
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void rebuilds.close()
    child.kill(signal)
  })
}
const code = await child.exited
for (const watcher of watchers) watcher.close()
await rebuilds.close()
process.exit(code)
