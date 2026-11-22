import { spawn, spawnSync } from "node:child_process"
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import process from "node:process"
import { setTimeout } from "node:timers/promises"
import { expect, it } from "bun:test"

const workspace = resolve(import.meta.dirname, "../../../..")

it("watches the real task graph without restarting the shell or publishing failed builds", async () => {
  const root = await mkdtemp(join(tmpdir(), "newsnext-task-graph-"))
  const write = async (path: string, content: string) => {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), content)
  }
  const run = (command: string, args: string[]) => {
    const result = spawnSync(command, args, { cwd: root, encoding: "utf8" })
    if (result.status !== 0) throw new Error(`${command}: ${result.stderr}`)
  }
  const graph = JSON.parse(await readFile(join(workspace, "turbo.json"), "utf8"))
  graph.globalPassThroughEnv.push("NEWSNEXT_TASK_FIXTURE")
  await write("turbo.json", JSON.stringify(graph))
  await write("package.json", JSON.stringify({
    name: "task-fixture",
    private: true,
    packageManager: JSON.parse(await readFile(join(workspace, "package.json"), "utf8")).packageManager,
    workspaces: ["apps/*", "packages/*", "scripts"],
    scripts: { "runtime:check": `bun "${join(root, "task.ts")}" root runtime:check` },
  }))
  await write(".gitignore", "node_modules\n.turbo\n.generated\ndist\n.cache\nevents\n")
  await write("task.ts", `
import { appendFileSync, existsSync } from "node:fs"
import { join } from "node:path"
const [owner, task] = process.argv.slice(2)
const root = process.env.NEWSNEXT_TASK_FIXTURE
appendFileSync(join(root, "events"), owner + "#" + task + "\\n")
if (owner === "@newsnext/web" && task === "build" && existsSync(join(root, ".cache/fail-web"))) process.exit(1)
if (task === "dev") setInterval(() => {}, 1000)
`)
  const manifests = ["scripts/package.json"]
  for (const parent of ["apps", "packages"]) {
    for (const entry of await readdir(join(workspace, parent), { withFileTypes: true })) {
      if (entry.isDirectory()) manifests.push(`${parent}/${entry.name}/package.json`)
    }
  }
  const packages = await Promise.all(manifests.map(async path => ({ path, data: JSON.parse(await readFile(join(workspace, path), "utf8")) })))
  const names = new Set(packages.map(({ data }) => data.name))
  for (const { path, data } of packages) {
    const dependencies = Object.fromEntries(Object.keys({ ...data.dependencies, ...data.devDependencies }).filter(name => names.has(name)).map(name => [name, "workspace:*"]))
    const scripts = Object.fromEntries(Object.keys(data.scripts ?? {}).map(task => [task, `bun "${join(root, "task.ts")}" ${data.name} ${task}`]))
    await write(path, JSON.stringify({ name: data.name, private: true, dependencies, scripts }))
  }
  for (const path of ["apps/web/src/view.ts", "apps/daemon/internal/server/service.go", "apps/desktop/native/macos/webview.mm", "apps/desktop/reader/index.ts", "scripts/cli/build.ts", "scripts/daemon/build.ts"]) await write(path, "initial")
  run("git", ["init", "-q"])
  run("git", ["add", "."])
  run("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", "commit", "-qm", "fixture"])
  run(process.execPath, ["install", "--lockfile-only"])

  const child = spawn(process.execPath, [join(workspace, "node_modules/turbo/bin/turbo"), "watch", "dev", "--filter=@newsnext/desktop", "--experimental-write-cache"], {
    cwd: root,
    env: { ...process.env, NEWSNEXT_TASK_FIXTURE: root, TURBO_TELEMETRY_DISABLED: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  })
  let logs = ""
  child.stdout.on("data", data => logs += data.toString())
  child.stderr.on("data", data => logs += data.toString())
  const exited = new Promise(resolve => child.once("exit", resolve))
  const events = async () => (await readFile(join(root, "events"), "utf8").catch(() => "")).trim().split("\n").filter(Boolean)
  const waitFor = async (predicate: (events: string[]) => boolean) => {
    for (let attempt = 0; attempt < 150; attempt++) {
      if (predicate(await events())) return
      if (child.exitCode !== null) throw new Error(logs)
      await setTimeout(100)
    }
    throw new Error(`Task graph did not settle:\n${logs}`)
  }
  try {
    await waitFor(events => events.includes("@newsnext/desktop#dev"))
    const initial = await events()
    for (const part of ["manifest", "assets", "reader", "native", "cli", "daemon", "web", "server"]) {
      expect(initial.indexOf(`@newsnext/desktop#dev:${part}`)).toBeLessThan(initial.indexOf("@newsnext/desktop#dev"))
    }
    await setTimeout(1000)
    const change = async (path: string, expected: string[], atomic = false) => {
      const offset = (await events()).length
      await write(atomic ? `${path}.tmp` : path, `edit ${offset}`)
      if (atomic) await rename(join(root, `${path}.tmp`), join(root, path))
      if (expected.length) await waitFor(events => expected.every(task => events.slice(offset).includes(task)))
      await setTimeout(1000)
      expect((await events()).slice(offset).sort()).toEqual([...expected].sort())
    }
    const web = ["@newsnext/web#build", "@newsnext/desktop#dev:web"]
    await change("apps/web/src/view.ts", web)
    await change("apps/web/src/view.ts", web, true)
    const beforeUnchangedWrite = await events()
    await write("apps/web/src/view.ts", await readFile(join(root, "apps/web/src/view.ts"), "utf8"))
    await setTimeout(1000)
    expect(await events()).toEqual(beforeUnchangedWrite)
    await change("apps/web/README.md", [])
    await change("apps/web/src/view.test.ts", [])
    await change("apps/daemon/dist/script-executor.js", [])
    await change("apps/desktop/native/macos/webview.mm", ["@newsnext/desktop#build:native", "@newsnext/desktop#dev:native"])
    await change("apps/daemon/internal/server/service.go", ["@newsnext/tooling#build:daemon", "@newsnext/tooling#build:cli", "@newsnext/desktop#dev:cli", "@newsnext/desktop#dev:daemon", "@newsnext/desktop#dev:server"])
    await change("scripts/cli/build.ts", ["@newsnext/tooling#build:cli", "@newsnext/desktop#dev:cli", "@newsnext/desktop#dev:server"])
    await change("scripts/daemon/build.ts", ["@newsnext/tooling#build:daemon", "@newsnext/desktop#dev:daemon", "@newsnext/desktop#dev:server"])
    await change("skills/newsnext-sdk/SKILL.md", ["@newsnext/tooling#build:cli", "@newsnext/desktop#dev:cli", "@newsnext/desktop#dev:server"])
    await write(".cache/fail-web", "fail")
    await change("apps/web/src/view.ts", ["@newsnext/web#build"])
    await rm(join(root, ".cache/fail-web"))
    await change("apps/web/src/view.ts", web)
    expect((await events()).filter(task => task === "@newsnext/desktop#dev")).toHaveLength(1)
  } finally {
    child.kill("SIGTERM")
    await exited
    await rm(root, { recursive: true, force: true })
  }
}, 60_000)
