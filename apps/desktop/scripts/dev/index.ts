import { resolve } from "node:path"
import process from "node:process"
import { binaryPath } from "mygo-cli"
import { createRebuildQueue } from "./rebuild-queue.ts"
import { desktopInputRoots, watchDesktopInput } from "./watched-inputs.ts"

const root = resolve(import.meta.dirname, "../..")
async function tasks(task: string) {
  const child = Bun.spawn([process.execPath, "task", task, "--filter=@newsnext/desktop"], { cwd: resolve(root, "../.."), env: process.env, stdout: "inherit", stderr: "inherit" })
  if (await child.exited !== 0) throw new Error(`Desktop build task failed: ${task}`)
}

const env = { ...process.env, NEWSNEXT_DESKTOP_MODE: "native", NEWSNEXT_DEV_WEB_URL: "http://127.0.0.1:3012" }
async function prepareResources(clean = false): Promise<void> {
  const child = Bun.spawn([process.execPath, "scripts/build/prepare-resources.ts", ...(clean ? ["--clean"] : [])], { cwd: root, env, stdout: "inherit", stderr: "inherit" })
  if (await child.exited !== 0) throw new Error("Desktop runtime preparation failed")
}
await prepareResources(true)
const rebuilds = createRebuildQueue(async () => {
  await tasks("artifacts")
  await prepareResources()
}, console.error)
const watchers: ReturnType<typeof watchDesktopInput>[] = []
try {
  for (const path of desktopInputRoots) watchers.push(watchDesktopInput(root, path, rebuilds.schedule))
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
