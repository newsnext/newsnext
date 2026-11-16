import { join, resolve } from "node:path"
import process from "node:process"
import { endpointPath, rpcCall, scopedIpcName } from "@newsnext/daemon/dev/ipc-client"
import { defaultConfigRoot } from "@newsnext/daemon/dev/server-config"
import { binaryPath } from "mygo-cli"
import { createRebuildQueue } from "./rebuild-queue.ts"
import { desktopArtifactTasks, desktopInputRoots, watchDesktopInput } from "./watched-inputs.ts"

const root = resolve(import.meta.dirname, "../..")
async function tasks(names: string[]) {
  if (!names.length) return
  const child = Bun.spawn([process.execPath, "task", ...names], { cwd: resolve(root, "../.."), env: process.env, stdout: "inherit", stderr: "inherit" })
  if (await child.exited !== 0) throw new Error(`Desktop build tasks failed: ${names.join(", ")}`)
}

const env = { ...process.env, NEWSNEXT_DESKTOP_MODE: "native" }
const configRoot = resolve(process.env.NEWSNEXT_CONFIG_DIR ?? defaultConfigRoot())
const database = resolve(process.env.NEWSNEXT_DESKTOP_DATABASE ?? join(configRoot, "data", "newsnext.history.db"))
const endpoint = process.env.NEWSNEXT_DESKTOP_ENDPOINT ?? endpointPath(scopedIpcName(database, configRoot))
async function prepareResources(clean = false, tasks: string[] = []): Promise<void> {
  const child = Bun.spawn([process.execPath, "scripts/build/prepare-resources.ts", ...(clean ? ["--clean"] : []), ...tasks], { cwd: root, env, stdout: "inherit", stderr: "inherit" })
  if (await child.exited !== 0) throw new Error("Desktop runtime preparation failed")
}
await prepareResources(true)
const pendingTasks = new Set<string>()
const rebuilds = createRebuildQueue(async () => {
  const selected = [...pendingTasks]
  pendingTasks.clear()
  try {
    await tasks(selected.includes("@newsnext/desktop#artifacts") ? ["@newsnext/desktop#artifacts"] : selected)
    await prepareResources(false, selected)
    if (selected.includes("@newsnext/daemon#build") || selected.includes("@newsnext/desktop#artifacts")) {
      if (await rpcCall(endpoint, "status", {}, 1000).then(() => true, () => false)) {
        const cli = join(root, ".generated/dev/resources/bin", process.platform === "win32" ? "newsnext.exe" : "newsnext")
        const restart = Bun.spawn([cli, "--config-dir", configRoot, "--db", database, "--ipc-name", endpoint.replace(/^.*[\\/]/, ""), "restart"], { env, stdout: "inherit", stderr: "inherit" })
        if (await restart.exited !== 0) throw new Error("Development server restart failed")
      }
    }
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
  const child = Bun.spawn([binaryPath(), "dev"], { cwd: root, env, stdin: "inherit", stdout: "inherit", stderr: "inherit" })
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
