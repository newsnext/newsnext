import { resolve } from "node:path"
import process from "node:process"
import { binaryPath } from "mygo-cli"
import { createRebuildQueue } from "./rebuild-queue.ts"
import { desktopArtifactTasks, desktopInputRoots, watchDesktopInput } from "./watched-inputs.ts"

const root = resolve(import.meta.dirname, "../..")
async function tasks(names: string[]) {
  if (!names.length) return
  const child = Bun.spawn([process.execPath, "task", ...names], { cwd: resolve(root, "../.."), env: process.env, stdout: "inherit", stderr: "inherit" })
  if (await child.exited !== 0) throw new Error(`Desktop build tasks failed: ${names.join(", ")}`)
}

const env = { ...process.env, NEWSNEXT_DESKTOP_MODE: "native", NEWSNEXT_DEV_WEB_URL: "http://127.0.0.1:3012" }
async function prepareResources(clean = false): Promise<void> {
  const child = Bun.spawn([process.execPath, "scripts/build/prepare-resources.ts", ...(clean ? ["--clean"] : [])], { cwd: root, env, stdout: "inherit", stderr: "inherit" })
  if (await child.exited !== 0) throw new Error("Desktop runtime preparation failed")
}
await prepareResources(true)
const pendingTasks = new Set<string>()
const rebuilds = createRebuildQueue(async () => {
  const selected = [...pendingTasks]
  pendingTasks.clear()
  try {
    await tasks(selected.includes("@newsnext/desktop#artifacts") ? ["@newsnext/desktop#artifacts"] : selected)
    await prepareResources()
  } catch (error) {
    for (const task of selected) pendingTasks.add(task)
    throw error
  }
}, console.error)
const watchers: ReturnType<typeof watchDesktopInput>[] = []
try {
  for (const path of desktopInputRoots) {
    watchers.push(watchDesktopInput(root, path, (changes) => {
      for (const task of desktopArtifactTasks(path, changes)) pendingTasks.add(task)
      rebuilds.schedule()
    }))
  }
  const child = Bun.spawn([binaryPath(), "dev", "-skip-dev-command"], { cwd: root, env, stdin: "inherit", stdout: "inherit", stderr: "inherit" })
  const interrupt = () => {
    void rebuilds.close()
    child.kill("SIGINT")
  }
  const terminate = () => {
    void rebuilds.close()
    child.kill("SIGTERM")
  }
  process.once("SIGINT", interrupt)
  process.once("SIGTERM", terminate)
  try {
    process.exitCode = await child.exited
  } finally {
    process.removeListener("SIGINT", interrupt)
    process.removeListener("SIGTERM", terminate)
  }
} finally {
  for (const watcher of watchers) watcher.close()
  await rebuilds.close()
}
